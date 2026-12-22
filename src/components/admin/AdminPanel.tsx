import { useCallback, useEffect, useRef, useState } from 'react';
import { signOut, type User } from 'firebase/auth';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  type Timestamp,
} from 'firebase/firestore';
import {
  BarChart3,
  Bell,
  Calculator,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  MapPin,
  Printer,
  Settings,
  Store,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from '../../firebase';
import type {
  AdminTab,
  Category,
  MenuItem,
  Neighborhood,
  Order,
  OrderStatus,
  ServerAdminSession,
  StoreSettings,
} from '../../types';
import { formatBRL } from '../../utils/format';
import { playOrderBell, unlockOrderSound } from '../../utils/sound';
import { BrandLogo } from '../BrandLogo';
import { AdminDashboard } from './AdminDashboard';
import { AdminMenu } from './AdminMenu';
import { AdminNeighborhoods } from './AdminNeighborhoods';
import { AdminOrders } from './AdminOrders';
import { AdminPOS } from './AdminPOS';
import { AdminReports } from './AdminReports';
import { AdminSettings } from './AdminSettings';
import { ThermalReceipt } from './ThermalReceipt';

interface AdminPanelProps {
  firebaseUser: User | null;
  hasFirestoreAdmin: boolean;
  serverSession: ServerAdminSession | null;
  settings: StoreSettings;
  categories: Category[];
  menuItems: MenuItem[];
  neighborhoods: Neighborhood[];
  syncedFromCloud: boolean;
  onSyncSeed: () => Promise<void>;
  onSaveSettings: (next: StoreSettings) => Promise<void>;
  onSaveCategory: (cat: Category) => Promise<void>;
  onRemoveCategory: (id: string) => Promise<void>;
  onSaveMenuItem: (item: MenuItem) => Promise<void>;
  onToggleAvailability: (item: MenuItem) => Promise<void>;
  onRemoveMenuItem: (id: string) => Promise<void>;
  onSaveNeighborhood: (hood: Neighborhood) => Promise<void>;
  onRemoveNeighborhood: (id: string) => Promise<void>;
  onBatchUpdateFees: (fee: number) => Promise<void>;
  onUploadFile: (file: File, folder?: string) => Promise<string>;
  onServerLogout: () => Promise<void>;
  onExit: () => void;
}

const NAV_ITEMS: { id: AdminTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'pdv', label: 'PDV Caixa', icon: Calculator },
  { id: 'orders', label: 'Pedidos', icon: ClipboardList },
  { id: 'menu', label: 'Cardápio', icon: UtensilsCrossed },
  { id: 'neighborhoods', label: 'Bairros', icon: MapPin },
  { id: 'reports', label: 'Relatórios', icon: BarChart3 },
  { id: 'settings', label: 'Configurações', icon: Settings },
];

const SOUND_STORAGE_KEY = 'roberts_grill_order_sound_v1';

export function AdminPanel({
  firebaseUser,
  hasFirestoreAdmin,
  serverSession,
  settings,
  categories,
  menuItems,
  neighborhoods,
  syncedFromCloud,
  onSyncSeed,
  onSaveSettings,
  onSaveCategory,
  onRemoveCategory,
  onSaveMenuItem,
  onToggleAvailability,
  onRemoveMenuItem,
  onSaveNeighborhood,
  onRemoveNeighborhood,
  onBatchUpdateFees,
  onUploadFile,
  onServerLogout,
  onExit,
}: AdminPanelProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');
  const [orders, setOrders] = useState<Order[]>([]);
  const [cloudNotice, setCloudNotice] = useState('');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SOUND_STORAGE_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [newOrderAlert, setNewOrderAlert] = useState<Order | null>(null);
  const [unseenOrdersCount, setUnseenOrdersCount] = useState(0);
  const [printingOrder, setPrintingOrder] = useState<Order | null>(null);

  const soundEnabledRef = useRef(soundEnabled);
  const activeTabRef = useRef(activeTab);
  const initialOrdersLoadedRef = useRef(false);
  const seenOrderIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, soundEnabled ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [soundEnabled]);

  useEffect(() => {
    activeTabRef.current = activeTab;
    if (activeTab === 'orders') {
      setUnseenOrdersCount(0);
    }
  }, [activeTab]);

  // Unlock Web Audio API on first user gesture inside the admin panel
  useEffect(() => {
    const unlock = () => {
      unlockOrderSound();
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const canWriteCloud = hasFirestoreAdmin;
  const displayEmail = firebaseUser?.email || serverSession?.email || 'Administrador';

  const getApiAuthHeaders = useCallback(async () => {
    const headers: Record<string, string> = {};
    let firebaseToken = '';
    if (auth.currentUser) {
      try {
        firebaseToken = await auth.currentUser.getIdToken();
      } catch {
        firebaseToken = '';
      }
    }
    const primary = firebaseToken || serverSession?.token || '';
    if (primary) {
      headers.Authorization = `Bearer ${primary}`;
    }
    if (serverSession?.token) {
      headers['x-admin-session'] = serverSession.token;
    }
    return headers;
  }, [serverSession?.token]);

  const processIncomingOrders = useCallback((parsed: Order[]) => {
    if (!initialOrdersLoadedRef.current) {
      seenOrderIdsRef.current = new Set(parsed.map((o) => o.id));
      initialOrdersLoadedRef.current = true;
    } else {
      const incoming = parsed.filter(
        (o) => !seenOrderIdsRef.current.has(o.id) && o.source === 'delivery'
      );
      for (const o of parsed) {
        seenOrderIdsRef.current.add(o.id);
      }
      if (incoming.length > 0) {
        const latest = incoming[0];
        setNewOrderAlert(latest);
        if (activeTabRef.current !== 'orders') {
          setUnseenOrdersCount((c) => c + incoming.length);
        }
        if (soundEnabledRef.current) {
          playOrderBell();
        }
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          try {
            navigator.vibrate([250, 120, 250]);
          } catch {
            // ignore vibration restriction
          }
        }
      }
    }
    setOrders(parsed);
  }, []);

  useEffect(() => {
    initialOrdersLoadedRef.current = false;
    seenOrderIdsRef.current = new Set();

    if (hasFirestoreAdmin) {
      const ordersPath = 'orders';
      const q = query(
        collection(db, ordersPath),
        orderBy('createdAt', 'desc'),
        limit(150)
      );

      const unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          setCloudNotice('');
          const parsed: Order[] = snapshot.docs.map((d) => {
            const data = d.data();
            const createdTs = data.createdAt as Timestamp | undefined;
            const updatedTs = data.updatedAt as Timestamp | undefined;
            return {
              ...(data as Omit<Order, 'id' | 'createdAt' | 'updatedAt'>),
              id: d.id,
              createdAt:
                createdTs && typeof createdTs.toDate === 'function'
                  ? createdTs.toDate()
                  : null,
              updatedAt:
                updatedTs && typeof updatedTs.toDate === 'function'
                  ? updatedTs.toDate()
                  : null,
            };
          });
          processIncomingOrders(parsed);
        },
        (error) => {
          const msg = error instanceof Error ? error.message : String(error);
          if (msg.toLowerCase().includes('permission')) {
            setCloudNotice('');
            return;
          }
          handleFirestoreError(error, OperationType.LIST, ordersPath);
        }
      );

      return unsubscribe;
    }

    if (!firebaseUser && !serverSession) {
      return;
    }

    let cancelled = false;
    const syncBlobOrders = async () => {
      try {
        const headers = await getApiAuthHeaders();
        if (!headers.Authorization && !headers['x-admin-session']) return;
        const res = await fetch('/api/orders', { headers, cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          orders?: Array<
            Omit<Order, 'createdAt' | 'updatedAt'> & {
              createdAtMs?: number;
              updatedAtMs?: number;
            }
          >;
        };
        if (cancelled || !Array.isArray(data.orders)) return;
        const parsed: Order[] = data.orders.map((o) => ({
          ...o,
          createdAt: typeof o.createdAtMs === 'number' ? new Date(o.createdAtMs) : null,
          updatedAt: typeof o.updatedAtMs === 'number' ? new Date(o.updatedAtMs) : null,
        }));
        processIncomingOrders(parsed);
      } catch {
        // ignore transient polling error
      }
    };

    syncBlobOrders();
    const timer = window.setInterval(syncBlobOrders, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [firebaseUser, getApiAuthHeaders, hasFirestoreAdmin, processIncomingOrders, serverSession]);

  // Repeat gentle bell reminder every 18s while a new order alert banner stays unacknowledged
  useEffect(() => {
    if (!newOrderAlert || !soundEnabled) return;
    const timer = window.setInterval(() => {
      if (soundEnabledRef.current) {
        playOrderBell(0.75);
      }
    }, 18_000);
    return () => window.clearInterval(timer);
  }, [newOrderAlert, soundEnabled]);

  const handlePrintOrder = (order: Order) => {
    setPrintingOrder(order);
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        window.print();
      }, 120);
    });
  };

  const handleToggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      if (next) {
        unlockOrderSound();
        playOrderBell(0.6);
      }
      return next;
    });
  };

  const handleTestSound = () => {
    unlockOrderSound();
    playOrderBell(0.9);
  };

  const handleLogout = async () => {
    if (firebaseUser) {
      await signOut(auth);
    }
    if (serverSession) {
      await onServerLogout();
    }
    onExit();
  };

  const handleOrderCreatedLocal = (order: Order) => {
    setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
  };

  const handleUpdateStatusLocal = (orderId: string, status: OrderStatus) => {
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, status, updatedAt: new Date() } : o))
    );
  };

  return (
    <div className="min-h-screen bg-[#0d0908] text-[#faf7f2] flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-[#120d0b] border-r border-[#2a201b] shrink-0 no-print">
        <div className="p-5 border-b border-[#2a201b] flex items-center gap-3">
          <BrandLogo size={38} customUrl={settings.logoUrl} />
          <div className="min-w-0">
            <p className="font-display text-xl font-bold leading-none truncate">
              {settings.name}
            </p>
            <p className="text-[11px] text-[#a6998f] mt-1 truncate">Painel Admin</p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            const badge = id === 'orders' ? unseenOrdersCount : 0;
            return (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#b91c1c] text-white'
                    : 'text-[#c7bbb1] hover:bg-[#1f1714] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" />
                  {label}
                </span>
                {badge > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-[#eab308] text-[#140d0b] text-[10px] font-bold font-mono tabular-nums animate-pulse">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#2a201b] space-y-2">
          <p className="text-[11px] text-[#9c8f85] truncate px-2">{displayEmail}</p>
          <button
            onClick={onExit}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#d6ccc2] hover:bg-[#1f1714] transition-colors cursor-pointer"
          >
            <Store className="w-4 h-4" />
            Ver loja pública
          </button>
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-red-300 hover:bg-red-950/40 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sair do painel
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar + Horizontal Nav */}
      <div className="lg:hidden sticky top-0 z-30 bg-[#120d0b]/95 backdrop-blur-md border-b border-[#2a201b] no-print">
        <div className="px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo size={30} customUrl={settings.logoUrl} />
            <span className="font-display text-lg font-bold truncate">Admin · {settings.name}</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={onExit}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#eab308] hover:bg-[#211815] cursor-pointer"
            >
              Loja
            </button>
            <button
              onClick={handleLogout}
              aria-label="Sair"
              className="p-2 rounded-lg text-red-300 hover:bg-red-950/40 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-3 pb-2.5">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            const badge = id === 'orders' ? unseenOrdersCount : 0;
            return (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#b91c1c] text-white'
                    : 'bg-[#1d1512] text-[#c7bbb1]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
                {badge > 0 && (
                  <span className="ml-0.5 px-1.5 rounded bg-[#eab308] text-[#140d0b] text-[10px] font-bold tabular-nums">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">

        {newOrderAlert && (
          <div className="no-print mb-5 p-4 rounded-2xl bg-[#3b150e] border-2 border-[#eab308] shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#eab308] text-[#140d0b] flex items-center justify-center shrink-0 animate-bounce">
                <Bell className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-bold text-[#faf7f2]">
                  Novo pedido recebido! #{newOrderAlert.code}
                </p>
                <p className="text-xs text-[#fef08a]">
                  {newOrderAlert.customerName} · {newOrderAlert.neighborhoodName} ·{' '}
                  <strong className="font-mono">{formatBRL(newOrderAlert.total)}</strong>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handlePrintOrder(newOrderAlert)}
                className="px-3.5 py-2 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Imprimir
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('orders');
                  setNewOrderAlert(null);
                  setUnseenOrdersCount(0);
                }}
                className="px-3.5 py-2 rounded-xl bg-[#eab308] hover:bg-[#ca9a06] text-[#140d0b] text-xs font-bold cursor-pointer"
              >
                Ver pedido
              </button>
              <button
                type="button"
                onClick={() => setNewOrderAlert(null)}
                aria-label="Dispensar alerta"
                className="p-2 rounded-lg text-[#d6ccc2] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {cloudNotice && (
          <div className="no-print mb-5 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-sm text-amber-200 leading-relaxed">
            {cloudNotice}
          </div>
        )}

        {activeTab === 'dashboard' && (
          <AdminDashboard
            orders={orders}
            syncedFromCloud={syncedFromCloud}
            onSyncSeed={onSyncSeed}
          />
        )}
        {activeTab === 'pdv' && (
          <AdminPOS
            categories={categories}
            menuItems={menuItems}
            settings={settings}
            orders={orders}
            canWriteCloud={canWriteCloud}
            serverToken={serverSession?.token}
            onOrderCreatedLocal={handleOrderCreatedLocal}
            onPrintOrder={handlePrintOrder}
          />
        )}
        {activeTab === 'orders' && (
          <AdminOrders
            orders={orders}
            settings={settings}
            canWriteCloud={canWriteCloud}
            serverToken={serverSession?.token}
            soundEnabled={soundEnabled}
            onToggleSound={handleToggleSound}
            onTestSound={handleTestSound}
            onUpdateStatusLocal={handleUpdateStatusLocal}
            onPrintOrder={handlePrintOrder}
          />
        )}
        {activeTab === 'menu' && (
          <AdminMenu
            categories={categories}
            menuItems={menuItems}
            onSaveCategory={onSaveCategory}
            onRemoveCategory={onRemoveCategory}
            onSaveMenuItem={onSaveMenuItem}
            onToggleAvailability={onToggleAvailability}
            onRemoveMenuItem={onRemoveMenuItem}
            onUploadFile={onUploadFile}
          />
        )}
        {activeTab === 'neighborhoods' && (
          <AdminNeighborhoods
            neighborhoods={neighborhoods}
            onSaveNeighborhood={onSaveNeighborhood}
            onRemoveNeighborhood={onRemoveNeighborhood}
            onBatchUpdateFees={onBatchUpdateFees}
          />
        )}
        {activeTab === 'reports' && <AdminReports orders={orders} />}
        {activeTab === 'settings' && (
          <AdminSettings
            settings={settings}
            onSaveSettings={onSaveSettings}
            onUploadFile={onUploadFile}
          />
        )}
      </main>

      {/* Global Thermal Receipt Print Portal (prints ONLY the selected order cleanly) */}
      {printingOrder && (
        <div className="print-only-container hidden print:block">
          <ThermalReceipt
            order={printingOrder}
            settings={settings}
            allOrders={orders}
            mode="print"
          />
        </div>
      )}
    </div>
  );
}
