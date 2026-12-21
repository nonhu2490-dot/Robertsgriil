import { useEffect, useState } from 'react';
import { signInWithPopup, signOut, type User } from 'firebase/auth';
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
  Calculator,
  ClipboardList,
  ExternalLink,
  LayoutDashboard,
  LogOut,
  MapPin,
  Settings,
  Store,
  UtensilsCrossed,
} from 'lucide-react';
import {
  auth,
  db,
  FIREBASE_PROJECT_ID,
  googleProvider,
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
import { BrandLogo } from '../BrandLogo';
import { AdminDashboard } from './AdminDashboard';
import { AdminMenu } from './AdminMenu';
import { AdminNeighborhoods } from './AdminNeighborhoods';
import { AdminOrders } from './AdminOrders';
import { AdminPOS } from './AdminPOS';
import { AdminReports } from './AdminReports';
import { AdminSettings } from './AdminSettings';

interface AdminPanelProps {
  firebaseUser: User | null;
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

const FIREBASE_PROVIDERS_URL = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`;

export function AdminPanel({
  firebaseUser,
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
  onBatchUpdateFees,
  onUploadFile,
  onServerLogout,
  onExit,
}: AdminPanelProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');
  const [orders, setOrders] = useState<Order[]>([]);
  const [cloudNotice, setCloudNotice] = useState('');

  const canWriteCloud = Boolean(firebaseUser);
  const displayEmail = firebaseUser?.email || serverSession?.email || 'Administrador';

  useEffect(() => {
    if (!firebaseUser) {
      return;
    }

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
            createdAt: createdTs && typeof createdTs.toDate === 'function' ? createdTs.toDate() : null,
            updatedAt: updatedTs && typeof updatedTs.toDate === 'function' ? updatedTs.toDate() : null,
          };
        });
        setOrders(parsed);
      },
      (error) => {
        const msg = error instanceof Error ? error.message : String(error);
        if (msg.toLowerCase().includes('permission')) {
          setCloudNotice(
            'Conecte a conta Google autorizada para sincronizar pedidos na nuvem em tempo real.'
          );
          return;
        }
        handleFirestoreError(error, OperationType.LIST, ordersPath);
      }
    );

    return unsubscribe;
  }, [firebaseUser]);

  const handleLogout = async () => {
    if (firebaseUser) {
      await signOut(auth);
    }
    if (serverSession) {
      await onServerLogout();
    }
    onExit();
  };

  const handleConnectGoogle = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      setCloudNotice('');
    } catch {
      setCloudNotice('Não foi possível conectar a conta Google agora.');
    }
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
            return (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#b91c1c] text-white'
                    : 'text-[#c7bbb1] hover:bg-[#1f1714] hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {label}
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
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
        {!canWriteCloud && (
          <div className="mb-5 p-4 rounded-2xl bg-[#1b1411] border border-[#3a2c26] flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
            <p className="text-xs text-[#d6ccc2] leading-relaxed">
              Painel aberto via e-mail e senha. Para gravar pedidos e alterações na nuvem em tempo real, conecte sua conta Google ou{' '}
              <a
                href={FIREBASE_PROVIDERS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#eab308] hover:underline inline-flex items-center gap-0.5"
              >
                ative E-mail/Senha no Firebase <ExternalLink className="w-3 h-3" />
              </a>
              .
            </p>
            <button
              onClick={handleConnectGoogle}
              className="px-3.5 py-2 rounded-xl bg-[#faf7f2] hover:bg-[#e8e2d8] text-[#140d0b] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Conectar Google
            </button>
          </div>
        )}

        {cloudNotice && (
          <div className="mb-5 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-sm text-amber-200 leading-relaxed no-print">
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
            onOrderCreatedLocal={handleOrderCreatedLocal}
          />
        )}
        {activeTab === 'orders' && (
          <AdminOrders
            orders={orders}
            canWriteCloud={canWriteCloud}
            onUpdateStatusLocal={handleUpdateStatusLocal}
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
    </div>
  );
}
