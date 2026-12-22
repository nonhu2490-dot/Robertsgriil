import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  storage,
} from '../firebase';
import {
  blobToDataUrl,
  compressImageToCompactDataUrl,
  prepareImageForUpload,
} from '../utils/image';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_MENU_ITEMS,
  DEFAULT_NEIGHBORHOODS,
  DEFAULT_STORE_SETTINGS,
} from '../data/seedData';
import type {
  Category,
  MenuItem,
  Neighborhood,
  StoreSettings,
} from '../types';

interface CloudCatalogSnapshot {
  settings: StoreSettings;
  categories: Category[];
  menuItems: MenuItem[];
  neighborhoods: Neighborhood[];
}

interface BlobCatalogResponse extends Partial<CloudCatalogSnapshot> {
  exists?: boolean;
  updatedAtMs?: number;
}

const CATALOG_CACHE_KEY = 'roberts_grill_catalog_v1';

interface CachedCatalogSnapshot extends CloudCatalogSnapshot {
  updatedAtMs: number;
}

function normalizeStoreSettings(sData: Partial<StoreSettings>): StoreSettings {
  return {
    ...DEFAULT_STORE_SETTINGS,
    ...sData,
    closedDays: Array.isArray(sData.closedDays)
      ? sData.closedDays
      : DEFAULT_STORE_SETTINGS.closedDays,
    paymentMethods:
      Array.isArray(sData.paymentMethods) && sData.paymentMethods.length > 0
        ? sData.paymentMethods
        : DEFAULT_STORE_SETTINGS.paymentMethods,
  };
}

function readCatalogCache(): CachedCatalogSnapshot | null {
  try {
    const raw = localStorage.getItem(CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedCatalogSnapshot>;
    if (!parsed?.settings || !Array.isArray(parsed.menuItems) || parsed.menuItems.length === 0) {
      return null;
    }
    return {
      settings: normalizeStoreSettings(parsed.settings),
      categories:
        Array.isArray(parsed.categories) && parsed.categories.length > 0
          ? parsed.categories
          : DEFAULT_CATEGORIES,
      menuItems: parsed.menuItems,
      neighborhoods:
        Array.isArray(parsed.neighborhoods) && parsed.neighborhoods.length > 0
          ? parsed.neighborhoods
          : DEFAULT_NEIGHBORHOODS,
      updatedAtMs: Number(parsed.updatedAtMs) || 0,
    };
  } catch {
    return null;
  }
}

function writeCatalogCache(snapshot: CloudCatalogSnapshot, updatedAtMs = Date.now()): void {
  try {
    localStorage.setItem(
      CATALOG_CACHE_KEY,
      JSON.stringify({ ...snapshot, updatedAtMs })
    );
  } catch {
    // ignore storage quota errors
  }
}

function sanitizeFirestoreId(rawId: string, prefix: string): string {
  const cleaned = rawId
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  return cleaned || `${prefix}-${Date.now()}`;
}

function sanitizeCategorySlug(rawSlug: string, fallbackId: string): string {
  const cleaned = rawSlug
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return cleaned || fallbackId.toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'categoria';
}

function getTimestampMillis(value: unknown): number {
  const ts = value as Timestamp | undefined;
  if (ts && typeof ts.toMillis === 'function') {
    return ts.toMillis();
  }
  return 0;
}

export function useStoreData(canWriteCloud = false, serverToken?: string | null) {
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORIES);
  const [menuItems, setMenuItems] = useState<MenuItem[]>(DEFAULT_MENU_ITEMS);
  const [neighborhoods, setNeighborhoods] = useState<Neighborhood[]>(DEFAULT_NEIGHBORHOODS);
  const [syncedFromCloud, setSyncedFromCloud] = useState(false);
  const [loadingCloud, setLoadingCloud] = useState(true);

  const buildAuthHeaders = useCallback(
    async (forceRefreshFirebase = false): Promise<Record<string, string>> => {
      const headers: Record<string, string> = {};
      let firebaseToken = '';
      if (auth.currentUser) {
        try {
          firebaseToken = await auth.currentUser.getIdToken(forceRefreshFirebase);
        } catch {
          firebaseToken = '';
        }
      }
      const primary = firebaseToken || serverToken || '';
      if (primary) {
        headers.Authorization = `Bearer ${primary}`;
      }
      if (serverToken) {
        headers['x-admin-session'] = serverToken;
      }
      return headers;
    },
    [serverToken]
  );

  const pushCatalogToBlob = useCallback(
    async (snapshot: CloudCatalogSnapshot): Promise<void> => {
      const headers = await buildAuthHeaders(false);
      if (!headers.Authorization && !headers['x-admin-session']) {
        throw new Error('Faça login no painel administrativo para salvar alterações na nuvem.');
      }

      const sendRequest = (authHeaders: Record<string, string>) =>
        fetch('/api/catalog', {
          method: 'POST',
          headers: {
            ...authHeaders,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(snapshot),
        });

      let res = await sendRequest(headers);
      if (res.status === 401 && auth.currentUser) {
        const refreshedHeaders = await buildAuthHeaders(true);
        res = await sendRequest(refreshedHeaders);
      }

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          errData.error || 'Não foi possível salvar as alterações no servidor.'
        );
      }
    },
    [buildAuthHeaders]
  );

  const loadCatalogFromFirestore = useCallback(async () => {
    setLoadingCloud(true);
    try {
      const [settingsSnap, catsSnap, itemsSnap, hoodsSnap, blobCatalog] = await Promise.all([
        getDoc(doc(db, 'storeSettings', 'main')),
        getDocs(query(collection(db, 'categories'), orderBy('order'), limit(50))),
        getDocs(query(collection(db, 'menuItems'), orderBy('order'), limit(200))),
        getDocs(query(collection(db, 'neighborhoods'), orderBy('name'), limit(200))),
        fetch('/api/catalog', { cache: 'no-store' })
          .then((r) => (r.ok ? (r.json() as Promise<BlobCatalogResponse>) : null))
          .catch(() => null),
      ]);

      let anyFirestoreData = false;
      let firestoreUpdatedAtMs = 0;

      const legacyItemIds = new Set([
        'alcatrina-especial',
        'combo-casal-brasa',
        'pudim-leite-condensado',
        'banana-caramelizada',
      ]);
      const legacyCategoryIds = new Set(['destaques', 'sobremesas', 'pratos', 'lanches']);
      const cloudHasLegacyMenu =
        itemsSnap.docs.some((d) => legacyItemIds.has(d.id)) ||
        catsSnap.docs.some((d) => legacyCategoryIds.has(d.id));

      let fsSettings: StoreSettings | null = null;
      let fsCategories: Category[] | null = null;
      let fsMenuItems: MenuItem[] | null = null;
      let fsNeighborhoods: Neighborhood[] | null = null;

      if (settingsSnap.exists() && !cloudHasLegacyMenu) {
        anyFirestoreData = true;
        firestoreUpdatedAtMs = Math.max(
          firestoreUpdatedAtMs,
          getTimestampMillis(settingsSnap.data().updatedAt)
        );
        const data = settingsSnap.data() as Partial<StoreSettings>;
        fsSettings = {
          ...DEFAULT_STORE_SETTINGS,
          ...data,
          closedDays: Array.isArray(data.closedDays)
            ? data.closedDays
            : DEFAULT_STORE_SETTINGS.closedDays,
          paymentMethods:
            Array.isArray(data.paymentMethods) && data.paymentMethods.length > 0
              ? data.paymentMethods
              : DEFAULT_STORE_SETTINGS.paymentMethods,
        };
      }

      if (!catsSnap.empty && !cloudHasLegacyMenu) {
        anyFirestoreData = true;
        for (const d of catsSnap.docs) {
          firestoreUpdatedAtMs = Math.max(
            firestoreUpdatedAtMs,
            getTimestampMillis(d.data().updatedAt)
          );
        }
        fsCategories = catsSnap.docs.map((d) => ({ ...(d.data() as Category), id: d.id }));
      }

      if (!itemsSnap.empty && !cloudHasLegacyMenu) {
        anyFirestoreData = true;
        for (const d of itemsSnap.docs) {
          firestoreUpdatedAtMs = Math.max(
            firestoreUpdatedAtMs,
            getTimestampMillis(d.data().updatedAt)
          );
        }
        fsMenuItems = itemsSnap.docs.map((d) => ({ ...(d.data() as MenuItem), id: d.id }));
      }

      if (!hoodsSnap.empty) {
        anyFirestoreData = true;
        for (const d of hoodsSnap.docs) {
          firestoreUpdatedAtMs = Math.max(
            firestoreUpdatedAtMs,
            getTimestampMillis(d.data().updatedAt)
          );
        }
        fsNeighborhoods = hoodsSnap.docs.map((d) => ({
          ...(d.data() as Neighborhood),
          id: d.id,
        }));
      }

      const blobValid = Boolean(
        blobCatalog?.exists &&
          blobCatalog.settings &&
          Array.isArray(blobCatalog.menuItems) &&
          blobCatalog.menuItems.length > 0
      );
      const blobUpdatedAtMs = Number(blobCatalog?.updatedAtMs || 0);

      // Prefer Blob catalog snapshot when it is newer than Firestore (e.g. edited via e-mail/senha)
      if (blobValid && (!anyFirestoreData || blobUpdatedAtMs > firestoreUpdatedAtMs)) {
        const nextSnapshot: CloudCatalogSnapshot = {
          settings: normalizeStoreSettings(blobCatalog!.settings!),
          categories:
            Array.isArray(blobCatalog!.categories) && blobCatalog!.categories.length > 0
              ? blobCatalog!.categories
              : DEFAULT_CATEGORIES,
          menuItems: blobCatalog!.menuItems!,
          neighborhoods:
            Array.isArray(blobCatalog!.neighborhoods) &&
            blobCatalog!.neighborhoods.length > 0
              ? blobCatalog!.neighborhoods
              : DEFAULT_NEIGHBORHOODS,
        };
        setSettings(nextSnapshot.settings);
        setCategories(nextSnapshot.categories);
        setMenuItems(nextSnapshot.menuItems);
        setNeighborhoods(nextSnapshot.neighborhoods);
        writeCatalogCache(nextSnapshot, blobUpdatedAtMs || Date.now());
        setSyncedFromCloud(true);
        return;
      }

      if (anyFirestoreData && !cloudHasLegacyMenu) {
        const nextSettings = fsSettings || DEFAULT_STORE_SETTINGS;
        const nextCategories = fsCategories || DEFAULT_CATEGORIES;
        const nextMenuItems = fsMenuItems || DEFAULT_MENU_ITEMS;
        const nextNeighborhoods = fsNeighborhoods || DEFAULT_NEIGHBORHOODS;
        setSettings(nextSettings);
        setCategories(nextCategories);
        setMenuItems(nextMenuItems);
        setNeighborhoods(nextNeighborhoods);
        writeCatalogCache(
          {
            settings: nextSettings,
            categories: nextCategories,
            menuItems: nextMenuItems,
            neighborhoods: nextNeighborhoods,
          },
          firestoreUpdatedAtMs || Date.now()
        );
        setSyncedFromCloud(true);
        return;
      }

      const cached = readCatalogCache();
      if (cached) {
        setSettings(cached.settings);
        setCategories(cached.categories);
        setMenuItems(cached.menuItems);
        setNeighborhoods(cached.neighborhoods);
      }

      setSyncedFromCloud(false);
    } catch (error) {
      const cached = readCatalogCache();
      if (cached) {
        setSettings(cached.settings);
        setCategories(cached.categories);
        setMenuItems(cached.menuItems);
        setNeighborhoods(cached.neighborhoods);
      }
      // Offline or unseeded fallback: keep cached/bundled catalog visible so 3G/offline users are never blocked
      console.warn('Usando cardápio local/cache:', error);
    } finally {
      setLoadingCloud(false);
    }
  }, []);

  useEffect(() => {
    loadCatalogFromFirestore();
  }, [loadCatalogFromFirestore]);

  const seedInitialDataToFirestore = useCallback(async () => {
    const nextSnapshot: CloudCatalogSnapshot = {
      settings: DEFAULT_STORE_SETTINGS,
      categories: DEFAULT_CATEGORIES,
      menuItems: DEFAULT_MENU_ITEMS,
      neighborhoods: DEFAULT_NEIGHBORHOODS,
    };

    if (!canWriteCloud) {
      if (!auth.currentUser && !serverToken) {
        throw new Error('Faça login novamente no painel administrativo para salvar alterações.');
      }
      await pushCatalogToBlob(nextSnapshot);
      writeCatalogCache(nextSnapshot);
      setSyncedFromCloud(true);
      setSettings(DEFAULT_STORE_SETTINGS);
      setCategories(DEFAULT_CATEGORIES);
      setMenuItems(DEFAULT_MENU_ITEMS);
      setNeighborhoods(DEFAULT_NEIGHBORHOODS);
      return;
    }

    try {
      const [existingCatsSnap, existingItemsSnap] = await Promise.all([
        getDocs(query(collection(db, 'categories'), limit(200))),
        getDocs(query(collection(db, 'menuItems'), limit(300))),
      ]);

      const validCatIds = new Set(DEFAULT_CATEGORIES.map((c) => c.id));
      const validItemIds = new Set(DEFAULT_MENU_ITEMS.map((i) => i.id));

      const batch1 = writeBatch(db);
      for (const oldCat of existingCatsSnap.docs) {
        if (!validCatIds.has(oldCat.id)) {
          batch1.delete(doc(db, 'categories', oldCat.id));
        }
      }
      for (const oldItem of existingItemsSnap.docs) {
        if (!validItemIds.has(oldItem.id)) {
          batch1.delete(doc(db, 'menuItems', oldItem.id));
        }
      }

      batch1.set(doc(db, 'storeSettings', 'main'), {
        ...DEFAULT_STORE_SETTINGS,
        updatedAt: serverTimestamp(),
      });

      for (const cat of DEFAULT_CATEGORIES) {
        batch1.set(doc(db, 'categories', cat.id), {
          ...cat,
          updatedAt: serverTimestamp(),
        });
      }

      for (const item of DEFAULT_MENU_ITEMS) {
        batch1.set(doc(db, 'menuItems', item.id), {
          ...item,
          updatedAt: serverTimestamp(),
        });
      }

      await batch1.commit();

      const batch2 = writeBatch(db);
      for (const hood of DEFAULT_NEIGHBORHOODS) {
        batch2.set(doc(db, 'neighborhoods', hood.id), {
          ...hood,
          updatedAt: serverTimestamp(),
        });
      }
      await batch2.commit();

      setSettings(DEFAULT_STORE_SETTINGS);
      setCategories(DEFAULT_CATEGORIES);
      setMenuItems(DEFAULT_MENU_ITEMS);
      setNeighborhoods(DEFAULT_NEIGHBORHOODS);
      writeCatalogCache(nextSnapshot);
      setSyncedFromCloud(true);
      pushCatalogToBlob(nextSnapshot).catch(() => {});
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'storeSettings/main');
    }
  }, [canWriteCloud, pushCatalogToBlob, serverToken]);

  const saveSettings = useCallback(
    async (next: StoreSettings) => {
      const nextSnapshot: CloudCatalogSnapshot = {
        settings: next,
        categories,
        menuItems,
        neighborhoods,
      };
      if (!canWriteCloud) {
        if (!auth.currentUser && !serverToken) {
          throw new Error('Faça login novamente no painel administrativo para salvar alterações.');
        }
        await pushCatalogToBlob(nextSnapshot);
        writeCatalogCache(nextSnapshot);
        setSyncedFromCloud(true);
        setSettings(next);
        return;
      }
      try {
        const payload = {
          name: next.name.trim().slice(0, 80),
          altName: (next.altName || '').trim().slice(0, 80),
          address: next.address.trim().slice(0, 200),
          phoneDisplay: next.phoneDisplay.trim().slice(0, 30),
          whatsappNumber: next.whatsappNumber.replace(/\D/g, '').slice(0, 15),
          openTime: next.openTime.slice(0, 5),
          closeTime: next.closeTime.slice(0, 5),
          closedDays: next.closedDays.slice(0, 7),
          minOrder: Math.max(0, Number(next.minOrder) || 0),
          deliveryTimeMin: Math.max(1, Number(next.deliveryTimeMin) || 1),
          deliveryTimeMax: Math.max(
            Math.max(1, Number(next.deliveryTimeMin) || 1),
            Number(next.deliveryTimeMax) || 30
          ),
          paymentMethods: next.paymentMethods.filter((m) => m.trim()).slice(0, 10),
          instagramUrl: (next.instagramUrl || '').trim().slice(0, 300),
          facebookUrl: (next.facebookUrl || '').trim().slice(0, 300),
          whatsappHeaderMessage: (next.whatsappHeaderMessage || '').trim().slice(0, 300),
          whatsappFooterMessage: (next.whatsappFooterMessage || '').trim().slice(0, 300),
          heroTitle: (next.heroTitle || '').trim().slice(0, 120),
          heroSubtitle: (next.heroSubtitle || '').trim().slice(0, 240),
          heroPrice: Math.max(0, Number(next.heroPrice) || 0),
          heroBannerUrl: (next.heroBannerUrl || '').trim().slice(0, 180000),
          logoUrl: (next.logoUrl || '').trim().slice(0, 180000),
          updatedAt: serverTimestamp(),
        };
        await setDoc(doc(db, 'storeSettings', 'main'), payload);
        setSettings(next);
        writeCatalogCache(nextSnapshot);
        setSyncedFromCloud(true);
        pushCatalogToBlob(nextSnapshot).catch(() => {});
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'storeSettings/main');
      }
    },
    [canWriteCloud, categories, menuItems, neighborhoods, pushCatalogToBlob, serverToken]
  );

  const saveCategory = useCallback(
    async (category: Category) => {
      const safeId = sanitizeFirestoreId(category.id, 'cat');
      const safeSlug = sanitizeCategorySlug(category.slug, safeId);
      const normalizedCat: Category = {
        ...category,
        id: safeId,
        name: category.name.trim().slice(0, 80),
        slug: safeSlug,
        order: Number(category.order) || 0,
        active: Boolean(category.active),
      };

      const computeNext = (prev: Category[]) => {
        const idx = prev.findIndex((c) => c.id === normalizedCat.id);
        const next = idx >= 0 ? [...prev] : [...prev, normalizedCat];
        if (idx >= 0) next[idx] = normalizedCat;
        return next.sort((a, b) => a.order - b.order);
      };

      const nextCats = computeNext(categories);
      const nextSnapshot: CloudCatalogSnapshot = {
        settings,
        categories: nextCats,
        menuItems,
        neighborhoods,
      };

      if (!canWriteCloud) {
        if (!auth.currentUser && !serverToken) {
          throw new Error('Faça login novamente no painel administrativo para salvar alterações.');
        }
        await pushCatalogToBlob(nextSnapshot);
        writeCatalogCache(nextSnapshot);
        setSyncedFromCloud(true);
        setCategories(nextCats);
        return;
      }
      try {
        await setDoc(doc(db, 'categories', normalizedCat.id), {
          id: normalizedCat.id,
          name: normalizedCat.name,
          slug: normalizedCat.slug,
          order: normalizedCat.order,
          active: normalizedCat.active,
          updatedAt: serverTimestamp(),
        });
        setCategories(computeNext);
        writeCatalogCache(nextSnapshot);
        pushCatalogToBlob(nextSnapshot).catch(() => {});
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `categories/${normalizedCat.id}`);
      }
    },
    [canWriteCloud, categories, menuItems, neighborhoods, pushCatalogToBlob, serverToken, settings]
  );

  const removeCategory = useCallback(
    async (categoryId: string) => {
      const nextCats = categories.filter((c) => c.id !== categoryId);
      const nextSnapshot: CloudCatalogSnapshot = {
        settings,
        categories: nextCats,
        menuItems,
        neighborhoods,
      };
      if (!canWriteCloud) {
        if (!auth.currentUser && !serverToken) {
          throw new Error('Faça login novamente no painel administrativo para salvar alterações.');
        }
        await pushCatalogToBlob(nextSnapshot);
        writeCatalogCache(nextSnapshot);
        setSyncedFromCloud(true);
        setCategories(nextCats);
        return;
      }
      try {
        await deleteDoc(doc(db, 'categories', categoryId));
        setCategories((prev) => prev.filter((c) => c.id !== categoryId));
        writeCatalogCache(nextSnapshot);
        pushCatalogToBlob(nextSnapshot).catch(() => {});
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `categories/${categoryId}`);
      }
    },
    [canWriteCloud, categories, menuItems, neighborhoods, pushCatalogToBlob, serverToken, settings]
  );

  const saveMenuItem = useCallback(
    async (item: MenuItem) => {
      const safeId = sanitizeFirestoreId(item.id, 'item');
      const safeCategoryId = sanitizeFirestoreId(
        item.categoryId || categories[0]?.id || 'espetinhos',
        'cat'
      );
      const cleanGallery = Array.from(
        new Set(
          (item.galleryUrls || [])
            .map((u) => (u || '').trim().slice(0, 180000))
            .filter(Boolean)
        )
      ).slice(0, 8);
      const normalizedItem: MenuItem = {
        ...item,
        id: safeId,
        categoryId: safeCategoryId,
        name: item.name.trim().slice(0, 100),
        description: item.description.trim().slice(0, 360),
        price: Math.max(0, Number(item.price) || 0),
        available: Boolean(item.available),
        featured: Boolean(item.featured),
        order: Number(item.order) || 0,
        optionGroups: (item.optionGroups || []).slice(0, 6),
        imageUrl: item.imageUrl ? item.imageUrl.trim().slice(0, 180000) : '',
        galleryUrls: cleanGallery,
        popularLabel: item.popularLabel ? item.popularLabel.trim().slice(0, 40) : '',
      };

      const computeNext = (prev: MenuItem[]) => {
        const idx = prev.findIndex((i) => i.id === normalizedItem.id);
        const next = idx >= 0 ? [...prev] : [...prev, normalizedItem];
        if (idx >= 0) next[idx] = normalizedItem;
        return next.sort((a, b) => a.order - b.order);
      };

      const nextItems = computeNext(menuItems);
      const nextSnapshot: CloudCatalogSnapshot = {
        settings,
        categories,
        menuItems: nextItems,
        neighborhoods,
      };

      if (!canWriteCloud) {
        if (!auth.currentUser && !serverToken) {
          throw new Error('Faça login novamente no painel administrativo para salvar alterações.');
        }
        await pushCatalogToBlob(nextSnapshot);
        writeCatalogCache(nextSnapshot);
        setSyncedFromCloud(true);
        setMenuItems(nextItems);
        return;
      }
      try {
        const payload: Record<string, unknown> = {
          id: normalizedItem.id,
          categoryId: normalizedItem.categoryId,
          name: normalizedItem.name,
          description: normalizedItem.description,
          price: normalizedItem.price,
          available: normalizedItem.available,
          featured: normalizedItem.featured,
          order: normalizedItem.order,
          optionGroups: normalizedItem.optionGroups,
          galleryUrls: cleanGallery,
          updatedAt: serverTimestamp(),
        };
        if (typeof normalizedItem.originalPrice === 'number' && normalizedItem.originalPrice > 0) {
          payload.originalPrice = normalizedItem.originalPrice;
        }
        if (normalizedItem.imageUrl) {
          payload.imageUrl = normalizedItem.imageUrl;
        }
        if (normalizedItem.popularLabel) {
          payload.popularLabel = normalizedItem.popularLabel;
        }

        await setDoc(doc(db, 'menuItems', normalizedItem.id), payload);
        setMenuItems(computeNext);
        writeCatalogCache(nextSnapshot);
        pushCatalogToBlob(nextSnapshot).catch(() => {});
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `menuItems/${normalizedItem.id}`);
      }
    },
    [canWriteCloud, categories, menuItems, neighborhoods, pushCatalogToBlob, serverToken, settings]
  );

  const toggleMenuItemAvailability = useCallback(
    async (item: MenuItem) => {
      const nextAvailable = !item.available;
      const nextItems = menuItems.map((i) =>
        i.id === item.id ? { ...i, available: nextAvailable } : i
      );
      const nextSnapshot: CloudCatalogSnapshot = {
        settings,
        categories,
        menuItems: nextItems,
        neighborhoods,
      };
      if (!canWriteCloud) {
        if (!auth.currentUser && !serverToken) {
          throw new Error('Faça login novamente no painel administrativo para salvar alterações.');
        }
        await pushCatalogToBlob(nextSnapshot);
        writeCatalogCache(nextSnapshot);
        setSyncedFromCloud(true);
        setMenuItems(nextItems);
        return;
      }
      try {
        await updateDoc(doc(db, 'menuItems', item.id), {
          available: nextAvailable,
          updatedAt: serverTimestamp(),
        });
        setMenuItems((prev) =>
          prev.map((i) => (i.id === item.id ? { ...i, available: nextAvailable } : i))
        );
        writeCatalogCache(nextSnapshot);
        pushCatalogToBlob(nextSnapshot).catch(() => {});
      } catch (error) {
        await saveMenuItem({ ...item, available: nextAvailable });
        console.warn('Item sincronizado automaticamente:', error);
      }
    },
    [
      canWriteCloud,
      categories,
      menuItems,
      neighborhoods,
      pushCatalogToBlob,
      saveMenuItem,
      serverToken,
      settings,
    ]
  );

  const removeMenuItem = useCallback(
    async (itemId: string) => {
      const nextItems = menuItems.filter((i) => i.id !== itemId);
      const nextSnapshot: CloudCatalogSnapshot = {
        settings,
        categories,
        menuItems: nextItems,
        neighborhoods,
      };
      if (!canWriteCloud) {
        if (!auth.currentUser && !serverToken) {
          throw new Error('Faça login novamente no painel administrativo para salvar alterações.');
        }
        await pushCatalogToBlob(nextSnapshot);
        writeCatalogCache(nextSnapshot);
        setSyncedFromCloud(true);
        setMenuItems(nextItems);
        return;
      }
      try {
        await deleteDoc(doc(db, 'menuItems', itemId));
        setMenuItems((prev) => prev.filter((i) => i.id !== itemId));
        writeCatalogCache(nextSnapshot);
        pushCatalogToBlob(nextSnapshot).catch(() => {});
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `menuItems/${itemId}`);
      }
    },
    [canWriteCloud, categories, menuItems, neighborhoods, pushCatalogToBlob, serverToken, settings]
  );

  const saveNeighborhood = useCallback(
    async (hood: Neighborhood) => {
      const safeId = sanitizeFirestoreId(hood.id, 'bairro');
      const normalizedHood: Neighborhood = {
        id: safeId,
        name: hood.name.trim().slice(0, 100),
        fee: Math.max(0, Math.min(500, Number(hood.fee) || 0)),
        active: Boolean(hood.active),
      };
      const computeNext = (prev: Neighborhood[]) => {
        const idx = prev.findIndex((h) => h.id === normalizedHood.id);
        const next = idx >= 0 ? [...prev] : [...prev, normalizedHood];
        if (idx >= 0) next[idx] = normalizedHood;
        return next.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      };

      const nextHoods = computeNext(neighborhoods);
      const nextSnapshot: CloudCatalogSnapshot = {
        settings,
        categories,
        menuItems,
        neighborhoods: nextHoods,
      };

      if (!canWriteCloud) {
        if (!auth.currentUser && !serverToken) {
          throw new Error('Faça login novamente no painel administrativo para salvar alterações.');
        }
        await pushCatalogToBlob(nextSnapshot);
        writeCatalogCache(nextSnapshot);
        setSyncedFromCloud(true);
        setNeighborhoods(nextHoods);
        return;
      }
      try {
        await setDoc(doc(db, 'neighborhoods', normalizedHood.id), {
          ...normalizedHood,
          updatedAt: serverTimestamp(),
        });
        setNeighborhoods(computeNext);
        writeCatalogCache(nextSnapshot);
        pushCatalogToBlob(nextSnapshot).catch(() => {});
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `neighborhoods/${normalizedHood.id}`);
      }
    },
    [canWriteCloud, categories, menuItems, neighborhoods, pushCatalogToBlob, serverToken, settings]
  );

  const batchUpdateNeighborhoodFees = useCallback(
    async (fee: number) => {
      const safeFee = Math.max(0, Math.min(500, Number(fee) || 0));
      const updated = neighborhoods.map((h) => ({ ...h, fee: safeFee }));
      const nextSnapshot: CloudCatalogSnapshot = {
        settings,
        categories,
        menuItems,
        neighborhoods: updated,
      };
      if (!canWriteCloud) {
        if (!auth.currentUser && !serverToken) {
          throw new Error('Faça login novamente no painel administrativo para salvar alterações.');
        }
        await pushCatalogToBlob(nextSnapshot);
        writeCatalogCache(nextSnapshot);
        setSyncedFromCloud(true);
        setNeighborhoods(updated);
        return;
      }
      try {
        const batch = writeBatch(db);
        for (const h of updated) {
          batch.set(doc(db, 'neighborhoods', h.id), {
            id: h.id,
            name: h.name,
            fee: h.fee,
            active: h.active,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        setNeighborhoods(updated);
        writeCatalogCache(nextSnapshot);
        pushCatalogToBlob(nextSnapshot).catch(() => {});
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'neighborhoods');
      }
    },
    [canWriteCloud, categories, menuItems, neighborhoods, pushCatalogToBlob, serverToken, settings]
  );

  const uploadMediaFile = useCallback(
    async (file: File, folder = 'products'): Promise<string> => {
      const prepared = await prepareImageForUpload(file);
      const imageDataUrl = await blobToDataUrl(prepared.blob);

      const postToUploadApi = async (authHeaders: Record<string, string>) =>
        fetch('/api/upload', {
          method: 'POST',
          headers: {
            ...authHeaders,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            imageBase64: imageDataUrl,
            contentType: prepared.contentType,
            folder,
          }),
        });

      const headers = await buildAuthHeaders(false);
      if (headers.Authorization || headers['x-admin-session']) {
        try {
          let res = await postToUploadApi(headers);

          if (res.status === 401 && auth.currentUser) {
            const refreshedHeaders = await buildAuthHeaders(true);
            res = await postToUploadApi(refreshedHeaders);
          }

          const data = (await res.json().catch(() => ({}))) as {
            url?: string;
            code?: string;
            error?: string;
          };

          if (res.ok && data.url) {
            return data.url;
          }

          if (res.status === 401) {
            throw new Error(
              data.error || 'Faça login novamente no painel administrativo para enviar fotos.'
            );
          }
        } catch (uploadErr) {
          if (
            uploadErr instanceof Error &&
            uploadErr.message.includes('permissão administrativa')
          ) {
            throw uploadErr;
          }
          // Fall through cleanly to Firebase Storage / embedded WebP fallback
        }
      }

      // Tier 2: Firebase Storage (when configured & signed in with Firebase Auth)
      if (auth.currentUser) {
        try {
          const storagePath = `roberts-grill/${folder}/${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 8)}.${prepared.extension}`;
          const fileRef = ref(storage, storagePath);
          await uploadBytes(fileRef, prepared.blob, { contentType: prepared.contentType });
          return await getDownloadURL(fileRef);
        } catch {
          // Fall through cleanly to compact Data URL fallback
        }
      }

      // Tier 3: Zero-failure compressed WebP fallback (saves in catalog/Firestore cleanly)
      return compressImageToCompactDataUrl(file);
    },
    [buildAuthHeaders]
  );

  return {
    settings,
    categories,
    menuItems,
    neighborhoods,
    syncedFromCloud,
    loadingCloud,
    refreshCatalog: loadCatalogFromFirestore,
    seedInitialDataToFirestore,
    saveSettings,
    saveCategory,
    removeCategory,
    saveMenuItem,
    toggleMenuItemAvailability,
    removeMenuItem,
    saveNeighborhood,
    batchUpdateNeighborhoodFees,
    uploadMediaFile,
  };
}
