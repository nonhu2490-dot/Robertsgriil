import { useMemo, useState } from 'react';
import { MessageCircle, Printer } from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../firebase';
import type { Order, OrderStatus } from '../../types';
import { formatBRL, ORDER_STATUS_META } from '../../utils/format';

interface AdminOrdersProps {
  orders: Order[];
  canWriteCloud: boolean;
  onUpdateStatusLocal: (orderId: string, status: OrderStatus) => void;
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
  canWriteCloud,
  onUpdateStatusLocal,
}: AdminOrdersProps) {
  const [filter, setFilter] = useState<'all' | OrderStatus>('all');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (filter === 'all') return orders;
    return orders.filter((o) => o.status === filter);
  }, [orders, filter]);

  const handleStatusChange = async (order: Order, nextStatus: OrderStatus) => {
    setUpdatingId(order.id);
    try {
      if (canWriteCloud) {
        await updateDoc(doc(db, 'orders', order.id), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      }
      onUpdateStatusLocal(order.id, nextStatus);
      if (selectedOrder?.id === order.id) {
        setSelectedOrder({ ...order, status: nextStatus });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-3xl font-bold text-[#faf7f2]">
          Gestão de pedidos
        </h1>
        <p className="text-sm text-[#a6998f]">
          Pedidos de delivery e PDV sincronizados em tempo real.
        </p>
      </div>

      {/* Filter tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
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
        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-10 text-center text-sm text-[#9c8f85]">
          Nenhum pedido encontrado neste filtro.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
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
                      onClick={() => {
                        setSelectedOrder(order);
                        setTimeout(() => window.print(), 100);
                      }}
                      title="Imprimir pedido"
                      className="h-9 w-9 rounded-lg bg-[#211815] hover:bg-[#2d211d] border border-[#3a2c26] text-[#faf7f2] flex items-center justify-center cursor-pointer"
                    >
                      <Printer className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedOrder && (
        <div className="hidden print:block text-black p-4 font-mono text-xs max-w-[300px]">
          <p className="text-center font-bold text-sm">Robert&apos;s Grill</p>
          <p className="text-center">Pedido #{selectedOrder.code}</p>
          <hr className="my-2 border-black" />
          <p>Cliente: {selectedOrder.customerName}</p>
          {selectedOrder.customerPhone && <p>Tel: {selectedOrder.customerPhone}</p>}
          {selectedOrder.address && <p>End: {selectedOrder.address}</p>}
          <p>Bairro: {selectedOrder.neighborhoodName}</p>
          <p>Pgto: {selectedOrder.paymentMethod}</p>
          <hr className="my-2 border-black" />
          {selectedOrder.items.map((item, i) => (
            <div key={i} className="flex justify-between">
              <span>
                {item.quantity}x {item.name}
              </span>
              <span>{formatBRL(item.lineTotal)}</span>
            </div>
          ))}
          <hr className="my-2 border-black" />
          <div className="flex justify-between font-bold">
            <span>TOTAL</span>
            <span>{formatBRL(selectedOrder.total)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
