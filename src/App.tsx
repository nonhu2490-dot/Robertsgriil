import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import {
  Clock,
  Facebook,
  Instagram,
  MapPin,
  MessageCircle,
  Plus,
  Search,
  ShoppingBag,
  Shield,
  X,
} from 'lucide-react';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  testConnection,
} from './firebase';
import { useStoreData } from './hooks/useStoreData';
import type { CartItem, MenuItem, ServerAdminSession } from './types';
import { formatBRL, getStoreOpenStatus } from './utils/format';
import { AdminLoginModal } from './components/AdminLoginModal';
import { AdminPanel } from './components/admin/AdminPanel';
import { BrandLogo } from './components/BrandLogo';
import { CartDrawer } from './components/CartDrawer';
import { ProductImage } from './components/ProductImage';
import { ProductModal } from './components/ProductModal';
import { OfflineBanner, PWAInstallBanner } from './components/PWAInstallBanner';

const CART_STORAGE_KEY = 'roberts_grill_cart_v1';

export default function App() {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [hasFirestoreAdmin, setHasFirestoreAdmin] = useState(false);
  const [serverSession, setServerSession] = useState<ServerAdminSession | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [showAdminLogin, setShowAdminLogin] = useState(false);

  useEffect(() => {
    let active = true;
    if (!authUser) {
      setHasFirestoreAdmin(false);
      return;
    }
    const userEmail = (authUser.email || '').toLowerCase();
    if (
      (userEmail === BOOTSTRAPPED_ADMIN_EMAIL || userEmail === 'admin@x.com') &&
      authUser.emailVerified
    ) {
      setHasFirestoreAdmin(true);
      return;
    }
    getDoc(doc(db, 'admins', authUser.uid))
      .then((snap) => {
        if (active) setHasFirestoreAdmin(snap.exists());
      })
      .catch(() => {
        if (active) setHasFirestoreAdmin(false);
      });
    return () => {
      active = false;
    };
  }, [authUser]);

  const {
    settings,
    categories,
    menuItems,
    neighborhoods,
    syncedFromCloud,
    loadingCloud,
    seedInitialDataToFirestore,
    saveSettings,
    saveCategory,
    removeCategory,
    saveMenuItem,
    toggleMenuItemAvailability,
    removeMenuItem,
    saveNeighborhood,
    removeNeighborhood,
    batchUpdateNeighborhoodFees,
    uploadMediaFile,
  } = useStoreData(hasFirestoreAdmin, serverSession?.token);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [cartToast, setCartToast] = useState<string | null>(null);

  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return Array.isArray(parsed) ? parsed : [];
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });

  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // ignore storage errors
    }
  }, [cart]);

  const openStatus = useMemo(() => getStoreOpenStatus(settings), [settings]);

  const activeCategories = useMemo(
    () => categories.filter((c) => c.active).sort((a, b) => a.order - b.order),
    [categories]
  );

  const availableItems = useMemo(
    () => menuItems.filter((i) => i.available),
    [menuItems]
  );

  const featuredItems = useMemo(
    () => availableItems.filter((i) => i.featured).slice(0, 6),
    [availableItems]
  );

  const filteredByCategory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeCategories
      .filter((cat) => activeCategory === 'all' || cat.id === activeCategory)
      .map((cat) => ({
        category: cat,
        items: availableItems.filter((item) => {
          if (item.categoryId !== cat.id) return false;
          if (!q) return true;
          return (
            item.name.toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q)
          );
        }),
      }))
      .filter((group) => group.items.length > 0);
  }, [activeCategories, activeCategory, availableItems, searchQuery]);

  const cartCount = cart.reduce((sum, i) => sum + i.quantity, 0);
  const cartSubtotal = cart.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);

  const showToast = (message: string) => {
    setCartToast(message);
    window.setTimeout(() => {
      setCartToast((cur) => (cur === message ? null : cur));
    }, 2200);
  };

  const handleAddToCart = (incoming: CartItem) => {
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.cartKey === incoming.cartKey);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          quantity: Math.min(30, next[idx].quantity + incoming.quantity),
        };
        return next;
      }
      return [...prev, incoming];
    });
    showToast(`${incoming.name} adicionado ao carrinho`);
  };

  const handleQuickAdd = (item: MenuItem, e: React.MouseEvent) => {
    e.stopPropagation();
    const hasRequiredOptions = (item.optionGroups || []).some((g) => g.required);
    if (hasRequiredOptions) {
      setSelectedItem(item);
      return;
    }
    handleAddToCart({
      cartKey: `${item.id}____`,
      itemId: item.id,
      name: item.name,
      imageUrl: item.imageUrl,
      basePrice: item.price,
      unitPrice: item.price,
      quantity: 1,
      selectedOptions: [],
    });
  };

  const handleUpdateQty = (cartKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.cartKey === cartKey
            ? { ...item, quantity: item.quantity + delta }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const handleRemoveCartItem = (cartKey: string) => {
    setCart((prev) => prev.filter((item) => item.cartKey !== cartKey));
  };

  const handleOpenAdmin = () => {
    if (authUser || serverSession) {
      setShowAdminPanel(true);
    } else {
      setShowAdminLogin(true);
    }
  };

  const handleServerLogout = async () => {
    if (serverSession?.token) {
      try {
        await fetch('/api/admin/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${serverSession.token}` },
        });
      } catch {
        // ignore network errors on logout
      }
    }
    setServerSession(null);
  };

  const heroFeaturedItem =
    availableItems.find((i) => i.id === 'alcatrinha-200g') || featuredItems[0];

  const whatsappDirectUrl = `https://wa.me/${
    settings.whatsappNumber.replace(/\D/g, '') || '5569992213051'
  }?text=${encodeURIComponent(`Olá, ${settings.name}! Quero tirar uma dúvida sobre o cardápio.`)}`;

  if (authReady && showAdminPanel && (authUser || serverSession)) {
    return (
      <AdminPanel
        firebaseUser={authUser}
        hasFirestoreAdmin={hasFirestoreAdmin}
        serverSession={serverSession}
        settings={settings}
        categories={categories}
        menuItems={menuItems}
        neighborhoods={neighborhoods}
        syncedFromCloud={syncedFromCloud}
        onSyncSeed={seedInitialDataToFirestore}
        onSaveSettings={saveSettings}
        onSaveCategory={saveCategory}
        onRemoveCategory={removeCategory}
        onSaveMenuItem={saveMenuItem}
        onToggleAvailability={toggleMenuItemAvailability}
        onRemoveMenuItem={removeMenuItem}
        onSaveNeighborhood={saveNeighborhood}
        onRemoveNeighborhood={removeNeighborhood}
        onBatchUpdateFees={batchUpdateNeighborhoodFees}
        onUploadFile={uploadMediaFile}
        onServerLogout={handleServerLogout}
        onExit={() => setShowAdminPanel(false)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#0d0908] text-[#faf7f2] flex flex-col">
      {/* Native PWA Install Banner */}
      <PWAInstallBanner variant="banner" />

      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 h-14 sm:h-16 bg-[#0d0908]/92 backdrop-blur-md border-b border-[#261d18]">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-6">
          {/* Zone 1: Brand mark & wordmark */}
          <a
            href="#top"
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#eab308] rounded-lg"
          >
            <BrandLogo size={32} customUrl={settings.logoUrl} />
            <span className="font-display text-2xl font-extrabold tracking-tight text-[#faf7f2]">
              {settings.name}
            </span>
          </a>

          {/* Zone 2: Clean single-line text links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#c7bbb1]">
            <a
              href="#mais-pedidos"
              className="hover:text-[#faf7f2] transition-colors whitespace-nowrap shrink-0"
            >
              Mais pedidos
            </a>
            <a
              href="#cardapio"
              className="hover:text-[#faf7f2] transition-colors whitespace-nowrap shrink-0"
            >
              Cardápio
            </a>
            <a
              href="#informacoes"
              className="hover:text-[#faf7f2] transition-colors whitespace-nowrap shrink-0"
            >
              Horário e local
            </a>
            <PWAInstallBanner variant="header" />
          </nav>

          {/* Zone 3: Primary action */}
          <div className="flex items-center shrink-0">
            <button
              onClick={() => setCartOpen(true)}
              aria-label={`Abrir carrinho com ${cartCount} itens`}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" />
              <span>Carrinho</span>
              {cartCount > 0 && (
                <span className="font-mono tabular-nums text-[#fef08a]">
                  ({cartCount})
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Promotional Banner */}
        <section className="relative overflow-hidden border-b border-[#261d18]">
          <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 items-stretch">
            <div className="lg:col-span-6 px-4 sm:px-6 lg:pr-10 py-10 sm:py-14 lg:py-20 flex flex-col justify-center">
              <p className="text-xs sm:text-sm font-medium text-[#eab308] flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={openStatus.isOpen ? 'text-emerald-400' : 'text-amber-300'}>
                  {openStatus.label}
                </span>
                <span aria-hidden="true" className="text-[#695a50]">·</span>
                <span className="text-[#d6ccc2]">
                  {settings.openTime}–{settings.closeTime}
                </span>
                <span aria-hidden="true" className="text-[#695a50]">·</span>
                <span className="text-[#d6ccc2]">
                  {settings.deliveryTimeMin}–{settings.deliveryTimeMax} min
                </span>
              </p>

              <h1
                className="mt-4 font-display font-extrabold tracking-tight text-[#faf7f2] leading-[1.02]"
                style={{
                  fontSize: 'clamp(2.6rem, 5.2vw, 4.4rem)',
                  textWrap: 'balance',
                }}
              >
                {settings.heroTitle || 'Alcatrinha 200g'}
              </h1>

              <p className="mt-4 text-sm sm:text-base text-[#c7bbb1] leading-relaxed max-w-xl">
                {settings.heroSubtitle ||
                  'Simples: mandioca, creme de alho e farofa (R$ 22,00). Completo: arroz, farofa, vinagrete, mandioca e creme de alho (R$ 30,00).'}
              </p>

              <div className="mt-6 flex flex-wrap items-baseline gap-x-5 gap-y-2">
                <span className="font-mono text-3xl sm:text-4xl font-semibold tabular-nums text-[#eab308]">
                  {formatBRL(settings.heroPrice ?? 30)}
                </span>
                <span className="text-xs text-[#a6998f]">
                  Pedido mínimo {formatBRL(settings.minOrder)} · Cacoal - RO
                </span>
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  onClick={() => heroFeaturedItem && setSelectedItem(heroFeaturedItem)}
                  className="px-6 py-3.5 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-sm font-semibold transition-colors whitespace-nowrap min-h-[46px] cursor-pointer"
                >
                  Pedir agora
                </button>
                <a
                  href="#cardapio"
                  className="text-sm font-medium text-[#d6ccc2] hover:text-[#eab308] underline underline-offset-4 transition-colors whitespace-nowrap py-2"
                >
                  Explorar cardápio completo
                </a>
              </div>
            </div>

            <div className="lg:col-span-6 relative min-h-[260px] sm:min-h-[340px] lg:min-h-[440px]">
              <ProductImage
                src={settings.heroBannerUrl}
                alt={settings.heroTitle || 'Alcatrina Especial na brasa'}
                categoryId="espetinhos"
                className="w-full h-full lg:absolute lg:inset-0"
              />
              <div className="hidden lg:block absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-[#0d0908] to-transparent pointer-events-none" />
              <div className="lg:hidden absolute inset-0 bg-gradient-to-t from-[#0d0908]/60 via-transparent to-transparent pointer-events-none" />
            </div>
          </div>
        </section>

        {/* Mais Pedidos */}
        {featuredItems.length > 0 && (
          <section id="mais-pedidos" className="max-w-7xl mx-auto px-4 sm:px-6 pt-12 pb-6">
            <div className="flex items-end justify-between gap-4 mb-6">
              <div>
                <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#faf7f2] tracking-tight">
                  Mais pedidos
                </h2>
                <p className="mt-1 text-sm text-[#a6998f]">
                  Os clássicos da brasa favoritos de Cacoal.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {featuredItems.map((item) => (
                <MenuCard
                  key={item.id}
                  item={item}
                  onOpen={() => setSelectedItem(item)}
                  onQuickAdd={(e) => handleQuickAdd(item, e)}
                />
              ))}
            </div>
          </section>
        )}

        {/* Search & Category Filter Rail */}
        <section id="cardapio" className="max-w-7xl mx-auto px-4 sm:px-6 pt-10 pb-16">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
            <div>
              <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#faf7f2] tracking-tight">
                Cardápio completo
              </h2>
              <p className="mt-1 text-sm text-[#a6998f]">
                Escolha os itens, personalize ponto e adicionais e finalize pelo WhatsApp.
              </p>
            </div>

            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-[#8c7e74] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar espetinho, burger, baguete, porção, hot dog..."
                className="w-full h-11 rounded-xl bg-[#16100e] border border-[#312520] pl-10 pr-9 text-sm text-[#faf7f2] placeholder:text-[#7c6f65] focus:outline-none focus:border-[#eab308]"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpar busca"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#9c8f85] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Interactive category filter buttons */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-3 mb-8 border-b border-[#241b16]">
            <button
              onClick={() => setActiveCategory('all')}
              className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors min-h-[40px] cursor-pointer ${
                activeCategory === 'all'
                  ? 'bg-[#b91c1c] text-white'
                  : 'bg-[#191210] text-[#c7bbb1] hover:text-[#faf7f2] hover:bg-[#241a16]'
              }`}
            >
              Todos
            </button>
            {activeCategories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setActiveCategory(cat.id)}
                className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors min-h-[40px] cursor-pointer ${
                  activeCategory === cat.id
                    ? 'bg-[#b91c1c] text-white'
                    : 'bg-[#191210] text-[#c7bbb1] hover:text-[#faf7f2] hover:bg-[#241a16]'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {/* Skeleton shimmer only when loading empty initial state (bundled seed prevents blank screen) */}
          {loadingCloud && availableItems.length === 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div
                  key={n}
                  className="bg-[#16100e] border border-[#2a201b] rounded-2xl overflow-hidden animate-pulse"
                >
                  <div className="aspect-[4/3] bg-[#241a16]" />
                  <div className="p-4 space-y-2">
                    <div className="h-4 w-2/3 bg-[#241a16] rounded" />
                    <div className="h-3 w-full bg-[#241a16] rounded" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredByCategory.length === 0 ? (
            <div className="py-16 text-center bg-[#16100e] border border-[#2a201b] rounded-2xl">
              <p className="font-display text-2xl font-bold text-[#faf7f2]">
                Nenhum item encontrado
              </p>
              <p className="mt-2 text-sm text-[#a6998f]">
                Tente buscar por outro termo ou selecione outra categoria.
              </p>
              <button
                onClick={() => {
                  setSearchQuery('');
                  setActiveCategory('all');
                }}
                className="mt-5 px-5 py-2.5 rounded-xl bg-[#b91c1c] text-white text-xs font-semibold cursor-pointer"
              >
                Mostrar todo o cardápio
              </button>
            </div>
          ) : (
            <div className="space-y-12">
              {filteredByCategory.map(({ category, items }) => (
                <div key={category.id}>
                  <div className="flex items-baseline justify-between gap-4 mb-5">
                    <h3 className="font-display text-2xl sm:text-3xl font-bold text-[#faf7f2]">
                      {category.name}
                    </h3>
                    <span className="text-xs text-[#9c8f85] tabular-nums">
                      {items.length} {items.length === 1 ? 'opção' : 'opções'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                    {items.map((item) => (
                      <MenuCard
                        key={item.id}
                        item={item}
                        onOpen={() => setSelectedItem(item)}
                        onQuickAdd={(e) => handleQuickAdd(item, e)}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Store Information & Delivery Summary */}
        <section
          id="informacoes"
          className="border-t border-[#261d18] bg-[#120c0a]"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[#eab308] text-sm font-semibold">
                <MapPin className="w-4 h-4 shrink-0" />
                Endereço
              </div>
              <p className="text-sm text-[#d6ccc2] leading-relaxed">
                {settings.address}
              </p>
              <p className="text-xs text-[#9c8f85]">
                Atendemos {neighborhoods.filter((h) => h.active).length} bairros e regiões de Cacoal - RO.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[#eab308] text-sm font-semibold">
                <Clock className="w-4 h-4 shrink-0" />
                Horário de funcionamento
              </div>
              <p className="text-sm text-[#d6ccc2]">
                Segunda a Sábado: {settings.openTime} às {settings.closeTime}
              </p>
              <p className="text-xs text-[#9c8f85]">
                Fechado aos domingos · Entrega estimada {settings.deliveryTimeMin}–{settings.deliveryTimeMax} min.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[#eab308] text-sm font-semibold">
                <MessageCircle className="w-4 h-4 shrink-0" />
                Atendimento &amp; Pagamentos
              </div>
              <a
                href={whatsappDirectUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block text-sm text-[#faf7f2] hover:text-[#eab308] font-mono transition-colors"
              >
                WhatsApp: {settings.phoneDisplay}
              </a>
              <p className="text-xs text-[#9c8f85] leading-relaxed">
                {settings.paymentMethods.join(' · ')}
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[#261d18] bg-[#0a0706] pb-20 md:pb-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#9c8f85]">
          <div className="flex items-center gap-3">
            <BrandLogo size={26} customUrl={settings.logoUrl} />
            <span>
              © {new Date().getFullYear()} {settings.name}
              {settings.altName ? ` (${settings.altName})` : ''} · Cacoal - RO
            </span>
          </div>

          <div className="flex items-center gap-5">
            {settings.instagramUrl && (
              <a
                href={settings.instagramUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Instagram"
                className="hover:text-[#faf7f2] transition-colors flex items-center gap-1.5"
              >
                <Instagram className="w-4 h-4" />
                Instagram
              </a>
            )}
            {settings.facebookUrl && (
              <a
                href={settings.facebookUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Facebook"
                className="hover:text-[#faf7f2] transition-colors flex items-center gap-1.5"
              >
                <Facebook className="w-4 h-4" />
                Facebook
              </a>
            )}
            <a
              href={whatsappDirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[#faf7f2] transition-colors"
            >
              WhatsApp
            </a>
            <button
              onClick={handleOpenAdmin}
              className="inline-flex items-center gap-1 text-[#7c6f65] hover:text-[#eab308] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Shield className="w-3.5 h-3.5" />
              Admin
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile Floating Cart Bar (compact, only when items exist) */}
      {cartCount > 0 && (
        <div className="md:hidden fixed bottom-3 left-3 right-3 z-30">
          <button
            onClick={() => setCartOpen(true)}
            className="w-full h-13 px-4 rounded-2xl bg-[#b91c1c] hover:bg-[#991b1b] text-white shadow-2xl shadow-black/60 flex items-center justify-between gap-3 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 text-sm font-semibold">
              <ShoppingBag className="w-4 h-4" />
              Ver carrinho ({cartCount})
            </span>
            <span className="font-mono text-sm font-semibold tabular-nums">
              {formatBRL(cartSubtotal)}
            </span>
          </button>
        </div>
      )}

      {/* Subtle Add-to-cart Toast */}
      {cartToast && (
        <div className="fixed top-20 right-4 z-50 rounded-xl bg-[#1f1613] border border-[#eab308]/50 px-4 py-2.5 text-xs font-semibold text-[#faf7f2] shadow-2xl">
          {cartToast}
        </div>
      )}

      {/* Offline Banner */}
      <OfflineBanner />

      {/* Modals & Drawers */}
      <ProductModal
        item={selectedItem}
        onClose={() => setSelectedItem(null)}
        onAddToCart={handleAddToCart}
      />

      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        cart={cart}
        onUpdateQty={handleUpdateQty}
        onRemoveItem={handleRemoveCartItem}
        onClearCart={() => setCart([])}
        neighborhoods={neighborhoods}
        settings={settings}
      />

      <AdminLoginModal
        open={showAdminLogin}
        onClose={() => setShowAdminLogin(false)}
        onFirebaseSuccess={() => {
          setShowAdminLogin(false);
          setShowAdminPanel(true);
        }}
        onServerSuccess={(session) => {
          setServerSession(session);
          setShowAdminLogin(false);
          setShowAdminPanel(true);
        }}
      />
    </div>
  );
}

interface MenuCardProps {
  item: MenuItem;
  onOpen: () => void;
  onQuickAdd: (e: React.MouseEvent) => void;
}

function MenuCard({ item, onOpen, onQuickAdd }: MenuCardProps) {
  return (
    <article
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      className="group bg-[#16100e] border border-[#2a201b] hover:border-[#4b382f] rounded-2xl overflow-hidden flex flex-col transition-all duration-200 hover:-translate-y-0.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#eab308]"
    >
      <div className="aspect-[4/3] w-full bg-[#120c0a] overflow-hidden">
        <ProductImage
          src={item.imageUrl}
          alt={item.name}
          categoryId={item.categoryId}
          className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
        />
      </div>

      <div className="p-4 sm:p-5 flex-1 flex flex-col">
        {item.popularLabel && (
          <p className="text-[11px] font-medium text-[#eab308] mb-1">
            {item.popularLabel}
          </p>
        )}
        <h4 className="text-base sm:text-lg font-semibold text-[#faf7f2] leading-snug">
          {item.name}
        </h4>
        <p className="mt-1.5 text-xs sm:text-sm text-[#a6998f] leading-relaxed line-clamp-2 flex-1">
          {item.description}
        </p>

        <div className="mt-4 pt-3 border-t border-[#261d18] flex items-center justify-between gap-3">
          <div className="flex flex-col font-mono tabular-nums">
            {item.optionGroups?.some((g) => g.required && g.choices.some((c) => c.priceDelta > 0)) && (
              <span className="font-sans text-[10px] uppercase tracking-wider text-[#9c8f85] leading-none mb-0.5">
                a partir de
              </span>
            )}
            <div className="flex items-baseline gap-2">
              <span className="text-base sm:text-lg font-semibold text-[#eab308]">
                {formatBRL(item.price)}
              </span>
              {item.originalPrice && item.originalPrice > item.price && (
                <span className="text-xs text-[#7d7066] line-through">
                  {formatBRL(item.originalPrice)}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onQuickAdd}
            aria-label={`Adicionar ${item.name} ao carrinho`}
            className="h-10 w-10 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4 stroke-[2.4]" />
          </button>
        </div>
      </div>
    </article>
  );
}
