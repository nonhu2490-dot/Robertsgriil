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
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  storage,
} from '../firebase';
import { prepareImageForUpload } from '../utils/image';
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

export function useStoreData(canWriteCloud = false, serverToken?: string | null) {
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORIES);
  const [menuItems, setMenuItems] = useState<MenuItem[]>(DEFAULT_MENU_ITEMS);
  const [neighborhoods, setNeighborhoods] = useState<Neighborhood[]>(DEFAULT_NEIGHBORHOODS);
  const [syncedFromCloud, setSyncedFromCloud] = useState(false);
  const [loadingCloud, setLoadingCloud] = useState(true);

  const loadCatalogFromFirestore = useCallback(async () => {
    setLoadingCloud(true);
    try {
      const [settingsSnap, catsSnap, itemsSnap, hoodsSnap] = await Promise.all([
        getDoc(doc(db, 'storeSettings', 'main')),
        getDocs(query(collection(db, 'categories'), orderBy('order'), limit(50))),
        getDocs(query(collection(db, 'menuItems'), orderBy('order'), limit(200))),
        getDocs(query(collection(db, 'neighborhoods'), orderBy('name'), limit(200))),
      ]);

      let anyCloudData = false;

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

      if (settingsSnap.exists() && !cloudHasLegacyMenu) {
        anyCloudData = true;
        const data = settingsSnap.data() as Partial<StoreSettings>;
        setSettings({
          ...DEFAULT_STORE_SETTINGS,
          ...data,
          closedDays: Array.isArray(data.closedDays)
            ? data.closedDays
            : DEFAULT_STORE_SETTINGS.closedDays,
          paymentMethods:
            Array.isArray(data.paymentMethods) && data.paymentMethods.length > 0
              ? data.paymentMethods
              : DEFAULT_STORE_SETTINGS.paymentMethods,
        });
      }

      if (!catsSnap.empty && !cloudHasLegacyMenu) {
        anyCloudData = true;
        setCategories(
          catsSnap.docs.map((d) => ({ ...(d.data() as Category), id: d.id }))
        );
      }

      if (!itemsSnap.empty && !cloudHasLegacyMenu) {
        anyCloudData = true;
        setMenuItems(
          itemsSnap.docs.map((d) => ({ ...(d.data() as MenuItem), id: d.id }))
        );
      }

      if (!hoodsSnap.empty) {
        anyCloudData = true;
        setNeighborhoods(
          hoodsSnap.docs.map((d) => ({ ...(d.data() as Neighborhood), id: d.id }))
        );
      }

      setSyncedFromCloud(anyCloudData && !cloudHasLegacyMenu);
    } catch (error) {
      // Offline or unseeded fallback: keep bundled catalog visible so 3G/offline users are never blocked
      console.warn('Usando cardápio local/cache:', error);
    } finally {
      setLoadingCloud(false);
    }
  }, []);

  useEffect(() => {
    loadCatalogFromFirestore();
  }, [loadCatalogFromFirestore]);

  const seedInitialDataToFirestore = useCallback(async () => {
    if (!canWriteCloud) {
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

      // Batch neighborhoods separately to stay comfortably under Firestore batch limits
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
      setSyncedFromCloud(true);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'storeSettings/main');
    }
  }, [canWriteCloud]);

  const saveSettings = useCallback(async (next: StoreSettings) => {
    if (!canWriteCloud) {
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
        heroBannerUrl: (next.heroBannerUrl || '').trim().slice(0, 500),
        logoUrl: (next.logoUrl || '').trim().slice(0, 500),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'storeSettings', 'main'), payload);
      setSettings(next);
      setSyncedFromCloud(true);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'storeSettings/main');
    }
  }, [canWriteCloud]);

  const saveCategory = useCallback(async (category: Category) => {
    const updateLocal = () =>
      setCategories((prev) => {
        const idx = prev.findIndex((c) => c.id === category.id);
        const next = idx >= 0 ? [...prev] : [...prev, category];
        if (idx >= 0) next[idx] = category;
        return next.sort((a, b) => a.order - b.order);
      });

    if (!canWriteCloud) {
      updateLocal();
      return;
    }
    try {
      await setDoc(doc(db, 'categories', category.id), {
        id: category.id,
        name: category.name.trim().slice(0, 80),
        slug: category.slug.slice(0, 80),
        order: Number(category.order) || 0,
        active: Boolean(category.active),
        updatedAt: serverTimestamp(),
      });
      updateLocal();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `categories/${category.id}`);
    }
  }, [canWriteCloud]);

  const removeCategory = useCallback(async (categoryId: string) => {
    if (!canWriteCloud) {
      setCategories((prev) => prev.filter((c) => c.id !== categoryId));
      return;
    }
    try {
      await deleteDoc(doc(db, 'categories', categoryId));
      setCategories((prev) => prev.filter((c) => c.id !== categoryId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `categories/${categoryId}`);
    }
  }, [canWriteCloud]);

  const saveMenuItem = useCallback(async (item: MenuItem) => {
    const updateLocal = () =>
      setMenuItems((prev) => {
        const idx = prev.findIndex((i) => i.id === item.id);
        const next = idx >= 0 ? [...prev] : [...prev, item];
        if (idx >= 0) next[idx] = item;
        return next.sort((a, b) => a.order - b.order);
      });

    if (!canWriteCloud) {
      updateLocal();
      return;
    }
    try {
      const payload: Record<string, unknown> = {
        id: item.id,
        categoryId: item.categoryId,
        name: item.name.trim().slice(0, 100),
        description: item.description.trim().slice(0, 360),
        price: Math.max(0, Number(item.price) || 0),
        available: Boolean(item.available),
        featured: Boolean(item.featured),
        order: Number(item.order) || 0,
        optionGroups: (item.optionGroups || []).slice(0, 6),
        updatedAt: serverTimestamp(),
      };
      if (typeof item.originalPrice === 'number' && item.originalPrice > 0) {
        payload.originalPrice = item.originalPrice;
      }
      if (item.imageUrl && item.imageUrl.trim()) {
        payload.imageUrl = item.imageUrl.trim().slice(0, 500);
      }
      if (item.popularLabel && item.popularLabel.trim()) {
        payload.popularLabel = item.popularLabel.trim().slice(0, 40);
      }

      await setDoc(doc(db, 'menuItems', item.id), payload);
      updateLocal();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `menuItems/${item.id}`);
    }
  }, [canWriteCloud]);

  const toggleMenuItemAvailability = useCallback(async (item: MenuItem) => {
    const nextAvailable = !item.available;
    if (!canWriteCloud) {
      setMenuItems((prev) =>
        prev.map((i) => (i.id === item.id ? { ...i, available: nextAvailable } : i))
      );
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
    } catch (error) {
      // If item not synced to cloud yet, create it cleanly
      await saveMenuItem({ ...item, available: nextAvailable });
      console.warn('Item sincronizado automaticamente:', error);
    }
  }, [canWriteCloud, saveMenuItem]);

  const removeMenuItem = useCallback(async (itemId: string) => {
    if (!canWriteCloud) {
      setMenuItems((prev) => prev.filter((i) => i.id !== itemId));
      return;
    }
    try {
      await deleteDoc(doc(db, 'menuItems', itemId));
      setMenuItems((prev) => prev.filter((i) => i.id !== itemId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `menuItems/${itemId}`);
    }
  }, [canWriteCloud]);

  const saveNeighborhood = useCallback(async (hood: Neighborhood) => {
    const updateLocal = () =>
      setNeighborhoods((prev) => {
        const idx = prev.findIndex((h) => h.id === hood.id);
        const next = idx >= 0 ? [...prev] : [...prev, hood];
        if (idx >= 0) next[idx] = hood;
        return next.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      });

    if (!canWriteCloud) {
      updateLocal();
      return;
    }
    try {
      await setDoc(doc(db, 'neighborhoods', hood.id), {
        id: hood.id,
        name: hood.name.trim().slice(0, 100),
        fee: Math.max(0, Math.min(500, Number(hood.fee) || 0)),
        active: Boolean(hood.active),
        updatedAt: serverTimestamp(),
      });
      updateLocal();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `neighborhoods/${hood.id}`);
    }
  }, [canWriteCloud]);

  const batchUpdateNeighborhoodFees = useCallback(
    async (fee: number) => {
      const safeFee = Math.max(0, Math.min(500, Number(fee) || 0));
      const updated = neighborhoods.map((h) => ({ ...h, fee: safeFee }));
      if (!canWriteCloud) {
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
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'neighborhoods');
      }
    },
    [canWriteCloud, neighborhoods]
  );

  const uploadMediaFile = useCallback(
    async (file: File, folder = 'products'): Promise<string> => {
      const prepared = await prepareImageForUpload(file);

      let bearerToken = '';
      if (auth.currentUser) {
        try {
          bearerToken = await auth.currentUser.getIdToken();
        } catch {
          bearerToken = '';
        }
      }
      if (!bearerToken && serverToken) {
        bearerToken = serverToken;
      }

      // 1. Upload via Vercel Blob API (public global CDN URL visible to every customer)
      if (bearerToken) {
        const res = await fetch('/api/upload', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${bearerToken}`,
            'Content-Type': prepared.contentType,
            'x-upload-folder': folder,
          },
          body: prepared.blob,
        });

        const data = (await res.json().catch(() => ({}))) as {
          url?: string;
          code?: string;
          error?: string;
        };

        if (res.ok && data.url) {
          return data.url;
        }

        // Only fall back to Firebase Storage if Vercel Blob isn't configured in this env
        if (res.status !== 503 && data.code !== 'BLOB_NOT_CONFIGURED') {
          throw new Error(data.error || 'Não foi possível enviar a imagem para a Vercel Blob.');
        }
      }

      // 2. Fallback to Firebase Storage (only when signed in with Firebase Auth)
      if (auth.currentUser) {
        const storagePath = `roberts-grill/${folder}/${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}.${prepared.extension}`;
        const fileRef = ref(storage, storagePath);
        await uploadBytes(fileRef, prepared.blob, { contentType: prepared.contentType });
        return getDownloadURL(fileRef);
      }

      throw new Error(
        'Para enviar fotos da galeria e aparecer para todos os clientes, confirme que o Vercel Blob está conectado (BLOB_READ_WRITE_TOKEN) ou entre com Google.'
      );
    },
    [serverToken]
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
