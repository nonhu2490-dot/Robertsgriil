import { useMemo, useState } from 'react';
import { Bell, BellOff, Eye, MessageCircle, Printer, Volume2, X } from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../firebase';
import type { Order, OrderStatus, StoreSettings } from '../../types';
import { formatBRL, ORDER_STATUS_META } from '../../utils/format';
import { ThermalReceipt } from './ThermalReceipt';

interface AdminOrdersProps {
  orders: Order[];
  settings: StoreSettings;
  canWriteCloud: boolean;
  serverToken?: string | null;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onTestSound: () => void;
  onUpdateStatusLocal: (orderId: string, status: OrderStatus) => void;
  onPrintOrder: (order: Order) => void;
}

const STATUS_FLOW: OrderStatus[] = [
  'recebido',
  'preparando',
  'saiu_entrega',
  'entregue',
  'cancelado',
];

export function AdminOrders({
  orders,
  settings,
  canWriteCloud,
  serverToken,
  soundEnabled,
  onToggleSound,
  onTestSound,
  onUpdateStatusLocal,
  onPrintOrder,
}: AdminOrdersProps) {
  const [filter, setFilter] = useState<'all' | OrderStatus>('all');
  const [previewOrder, setPreviewOrder] = useState<Order | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [statusError, setStatusError] = useState('');

  const filtered = useMemo(() => {
    if (filter === 'all') return orders;
    return orders.filter((o) => o.status === filter);
  }, [orders, filter]);

  const handleStatusChange = async (order: Order, nextStatus: OrderStatus) => {
    setUpdatingId(order.id);
    setStatusError('');
    try {
      if (canWriteCloud) {
        await updateDoc(doc(db, 'orders', order.id), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      } else {
        const sendPatch = async (forceRefresh = false) => {
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
          };
          if (auth.currentUser) {
            const tok = await auth.currentUser.getIdToken(forceRefresh);
            headers.Authorization = `Bearer ${tok}`;
          } else if (serverToken) {
            headers.Authorization = `Bearer ${serverToken}`;
          }
          if (serverToken) {
            headers['x-admin-session'] = serverToken;
          }
          return fetch('/api/orders', {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ id: order.id, status: nextStatus }),
          });
        };

        let res = await sendPatch(false);
        if (res.status === 401 && auth.currentUser) {
          res = await sendPatch(true);
        }
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || 'Não foi possível atualizar o status do pedido.');
        }
      }
      onUpdateStatusLocal(order.id, nextStatus);
      if (previewOrder?.id === order.id) {
        setPreviewOrder({ ...order, status: nextStatus });
      }
    } catch (error) {
      if (canWriteCloud) {
        handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
      } else {
        setStatusError(
          error instanceof Error
            ? error.message
            : 'Não foi possível atualizar o status do pedido.'
        );
      }
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#faf7f2]">
            Gestão de pedidos
          </h1>
          <p className="text-sm text-[#a6998f]">
            Pedidos de delivery e PDV sincronizados em tempo real.
          </p>
        </div>

        {/* Bell alert controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleSound}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              soundEnabled
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25'
                : 'bg-[#1b1411] border-[#312520] text-[#9c8f85] hover:text-white'
            }`}
          >
            {soundEnabled ? (
              <Bell className="w-4 h-4 shrink-0" />
            ) : (
              <BellOff className="w-4 h-4 shrink-0" />
            )}
            {soundEnabled ? 'Sininho ativo' : 'Sininho silenciado'}
          </button>

          <button
            type="button"
            onClick={onTestSound}
            title="Testar som de novo pedido"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#211815] hover:bg-[#2c201c] border border-[#3a2c26] text-xs font-semibold text-[#eab308] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Volume2 className="w-4 h-4 shrink-0" />
            Testar som
          </button>
        </div>
      </div>

      {statusError && (
        <p className="no-print text-xs font-medium text-red-300 bg-red-500/10 border border-red-500/30 rounded-xl px-4 py-3">
          {statusError}
        </p>
      )}

      {/* Filter tabs */}
      <div className="no-print flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        <button
          onClick={() => setFilter('all')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
            filter === 'all'
              ? 'bg-[#b91c1c] text-white'
              : 'bg-[#1b1411] text-[#c7bbb1] hover:text-white'
          }`}
        >
          Todos ({orders.length})
        </button>
        {STATUS_FLOW.map((st) => {
          const count = orders.filter((o) => o.status === st).length;
          return (
            <button
              key={st}
              onClick={() => setFilter(st)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                filter === st
                  ? 'bg-[#b91c1c] text-white'
                  : 'bg-[#1b1411] text-[#c7bbb1] hover:text-white'
              }`}
            >
              {ORDER_STATUS_META[st].label} ({count})
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <div className="no-print bg-[#16100e] border border-[#2d221d] rounded-2xl p-10 text-center text-sm text-[#9c8f85]">
          Nenhum pedido encontrado neste filtro.
        </div>
      ) : (
        <div className="no-print grid grid-cols-1 xl:grid-cols-2 gap-4">
          {filtered.map((order) => {
            const meta = ORDER_STATUS_META[order.status];
            const cleanPhone = (order.customerPhone || '').replace(/\D/g, '');
            const waPhone = cleanPhone.startsWith('55') ? cleanPhone : `55${cleanPhone}`;

            return (
              <div
                key={order.id}
                className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5 flex flex-col gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-sm font-semibold text-[#eab308]">
                      #{order.code}{' '}
                      <span className="text-xs font-sans font-normal text-[#9c8f85]">
                        · {order.source === 'pdv' ? 'PDV Balcão' : 'Delivery'}
                        {order.createdAt
                          ? ` · ${order.createdAt.toLocaleTimeString('pt-BR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : ''}
                      </span>
                    </p>
                    <h3 className="mt-1 text-base font-semibold text-[#faf7f2]">
                      {order.customerName}
                    </h3>
                    <p className="text-xs text-[#a6998f]">
                      {order.neighborhoodName}
                      {order.address ? ` · ${order.address}` : ''}
                    </p>
                  </div>

                  <span
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold shrink-0 ${meta.bgClass} ${meta.colorClass}`}
                  >
                    {meta.label}
                  </span>
                </div>

                <div className="bg-[#1d1512] rounded-xl p-3 space-y-1.5 text-xs text-[#d6ccc2]">
                  {order.items.map((item, idx) => (
                    <div key={idx} className="flex justify-between gap-2">
                      <span>
                        <strong className="text-[#faf7f2]">{item.quantity}x</strong> {item.name}
                        {item.optionsSummary ? (
                          <span className="text-[#9c8f85]"> ({item.optionsSummary})</span>
                        ) : null}
                        {item.notes ? (
                          <span className="block text-amber-300/90 pl-4">
                            Obs: {item.notes}
                          </span>
                        ) : null}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {formatBRL(item.lineTotal)}
                      </span>
                    </div>
                  ))}
                  {order.notes && (
                    <p className="pt-1.5 border-t border-[#2d221d] text-amber-300">
                      Obs: {order.notes}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="text-xs text-[#a6998f]">
                    <span>{order.paymentMethod}</span>
                    {order.changeFor ? <span> · Troco: {order.changeFor}</span> : null}
                    <span className="block font-mono text-base font-semibold tabular-nums text-[#eab308]">
                      {formatBRL(order.total)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <select
                      disabled={updatingId === order.id}
                      value={order.status}
                      onChange={(e) =>
                        handleStatusChange(order, e.target.value as OrderStatus)
                      }
                      aria-label={`Status do pedido ${order.code}`}
                      className="h-9 rounded-lg bg-[#211815] border border-[#3a2c26] px-2.5 text-xs font-medium text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                    >
                      {STATUS_FLOW.map((st) => (
                        <option key={st} value={st}>
                          {ORDER_STATUS_META[st].label}
                        </option>
                      ))}
                    </select>

                    {cleanPhone.length >= 10 && (
                      <a
                        href={`https://wa.me/${waPhone}?text=${encodeURIComponent(
                          `Olá, ${order.customerName}! Seu pedido #${order.code} no Robert's Grill está com status: *${meta.label}*.`
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Notificar cliente no WhatsApp"
                        className="h-9 w-9 rounded-lg bg-[#15803d] hover:bg-[#166534] text-white flex items-center justify-center transition-colors"
                      >
                        <MessageCircle className="w-4 h-4" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => setPreviewOrder(order)}
                      title="Visualizar comanda"
                      className="h-9 w-9 rounded-lg bg-[#211815] hover:bg-[#2d211d] border border-[#3a2c26] text-[#d6ccc2] hover:text-white flex items-center justify-center cursor-pointer"
                    >
                      <Eye className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onPrintOrder(order)}
                      title="Imprimir comanda"
                      className="h-9 px-3 rounded-lg bg-[#b91c1c] hover:bg-[#991b1b] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-4 h-4" />
                      Imprimir
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Comanda Preview Modal */}
      {previewOrder && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          onClick={() => setPreviewOrder(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[#16100e] border border-[#312520] p-5 space-y-4 max-h-[92vh] overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-2xl font-bold text-[#faf7f2]">
                Comanda #{previewOrder.code}
              </h3>
              <button
                onClick={() => setPreviewOrder(null)}
                aria-label="Fechar"
                className="p-2 text-[#a6998f] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <ThermalReceipt
              order={previewOrder}
              settings={settings}
              allOrders={orders}
              mode="preview"
            />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPreviewOrder(null)}
                className="flex-1 h-11 rounded-xl bg-[#211815] hover:bg-[#2d211d] border border-[#3a2c26] text-xs font-semibold text-[#d6ccc2] cursor-pointer"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={() => onPrintOrder(previewOrder)}
                className="flex-1 h-11 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-xs font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Imprimir comanda
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
