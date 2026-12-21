import type { Order, StoreSettings } from '../../types';
import { formatBRL } from '../../utils/format';

interface ThermalReceiptProps {
  order: Order;
  settings: StoreSettings;
  allOrders?: Order[];
  mode?: 'print' | 'preview';
}

const STORE_CNPJ = '60.752.877/0001-60';
const SEPARATOR = '--------------------------------';

function isPickupOrder(order: Order): boolean {
  const hood = (order.neighborhoodName || '').trim().toLowerCase();
  const addr = (order.address || '').trim().toLowerCase();
  return (
    order.source === 'pdv' ||
    hood === 'balcão' ||
    hood === 'balcao' ||
    hood.includes('retirada') ||
    addr.includes('retirada')
  );
}

function padTwo(n: number): string {
  return String(n).padStart(2, '0');
}

function formatCreatedAt(date: Date): string {
  return `${padTwo(date.getDate())}/${padTwo(date.getMonth() + 1)}/${date.getFullYear()} ${padTwo(
    date.getHours()
  )}:${padTwo(date.getMinutes())}:${padTwo(date.getSeconds())}`;
}

function countCustomerOrders(order: Order, allOrders?: Order[]): number {
  if (!allOrders || allOrders.length === 0) return 1;
  const phoneDigits = (order.customerPhone || '').replace(/\D/g, '');
  const nameKey = (order.customerName || '').trim().toLowerCase();
  const matches = allOrders.filter((o) => {
    const oPhone = (o.customerPhone || '').replace(/\D/g, '');
    if (phoneDigits.length >= 8 && oPhone.length >= 8) {
      return oPhone === phoneDigits;
    }
    return nameKey.length > 0 && (o.customerName || '').trim().toLowerCase() === nameKey;
  }).length;
  return Math.max(1, matches);
}

export function ThermalReceipt({
  order,
  settings,
  allOrders,
  mode = 'print',
}: ThermalReceiptProps) {
  const createdAt = order.createdAt || new Date();
  const totalQty = order.items.reduce((sum, i) => sum + i.quantity, 0);
  const pickup = isPickupOrder(order);
  const customerOrderCount = countCustomerOrders(order, allOrders);
  const storeLabel = settings.altName?.includes("C' Roberts")
    ? "C`Robertsgrill"
    : settings.name || "C`Robertsgrill";

  const containerClass =
    mode === 'preview'
      ? 'bg-[#fafafa] text-[#111111] font-mono text-[11.5px] leading-[1.35] w-full max-w-[272px] mx-auto px-3.5 py-4 rounded shadow-xl border border-neutral-300'
      : 'thermal-receipt hidden print:block bg-white text-black font-mono text-[10.5px] leading-[1.32] w-[54mm] max-w-[260px] mx-auto px-1 py-1';

  return (
    <div className={containerClass}>
      {/* Top Header */}
      <p className="text-center tracking-wide">CUPOM NAO FISCAL</p>
      <p className="text-center overflow-hidden whitespace-nowrap leading-none my-1">
        {SEPARATOR}
      </p>
      <div className="text-center">
        <p>{storeLabel}</p>
        <p>CNPJ: {STORE_CNPJ}</p>
      </div>
      <p className="text-center overflow-hidden whitespace-nowrap leading-none my-1">
        {SEPARATOR}
      </p>

      {/* Order Number & Mode */}
      <div className="text-center py-1">
        <p className="tracking-wide">PEDIDO</p>
        <p className="font-bold text-[13px] mt-2">** {order.code} **</p>
        <p className="uppercase mt-0.5">
          {pickup ? 'RETIRADA NO LOCAL' : 'ENTREGA'}
        </p>
      </div>

      <p className="mt-2 tabular-nums">
        Criado em:&nbsp;&nbsp;{formatCreatedAt(createdAt)}
      </p>

      <p className="text-center overflow-hidden whitespace-nowrap leading-none my-1">
        {SEPARATOR}
      </p>

      {/* Products */}
      <div className="py-0.5">
        <p className="text-center tracking-wide">PRODUTOS</p>
        <p className="text-center mb-1.5">Total de itens: {totalQty}</p>

        <div className="space-y-2">
          {order.items.map((item, idx) => (
            <div key={idx}>
              <div className="flex justify-between items-start gap-2">
                <span className="flex-1 break-words">
                  {item.quantity} {item.name}
                </span>
                <span className="whitespace-nowrap tabular-nums shrink-0">
                  {formatBRL(item.lineTotal)}
                </span>
              </div>
              {item.optionsSummary && (
                <p className="break-words">{item.optionsSummary}</p>
              )}
              {item.notes && (
                <p className="break-words">Obs: {item.notes}</p>
              )}
            </div>
          ))}
        </div>
      </div>

      <p className="text-center overflow-hidden whitespace-nowrap leading-none my-2">
        {SEPARATOR}
      </p>

      {/* Payment */}
      <div className="py-0.5">
        <p className="text-center tracking-wide mb-2">PAGAMENTO</p>

        <div className="space-y-0.5">
          <div className="flex justify-between gap-2">
            <span>Total dos itens:</span>
            <span className="tabular-nums whitespace-nowrap">
              {formatBRL(order.subtotal)}
            </span>
          </div>
          {!pickup && order.deliveryFee > 0 && (
            <div className="flex justify-between gap-2">
              <span>Taxa de entrega:</span>
              <span className="tabular-nums whitespace-nowrap">
                {formatBRL(order.deliveryFee)}
              </span>
            </div>
          )}
          {order.discount > 0 && (
            <div className="flex justify-between gap-2">
              <span>Desconto:</span>
              <span className="tabular-nums whitespace-nowrap">
                -{formatBRL(order.discount)}
              </span>
            </div>
          )}
          <div className="flex justify-between gap-2 font-bold">
            <span>TOTAL:</span>
            <span className="tabular-nums whitespace-nowrap">
              {formatBRL(order.total)}
            </span>
          </div>
        </div>

        <div className="mt-3 space-y-0.5">
          <div className="flex justify-between gap-2">
            <span>Forma de pagamento:</span>
            <span className="text-right break-words">{order.paymentMethod}</span>
          </div>
          {order.changeFor && (
            <div className="flex justify-between gap-2">
              <span>Troco para:</span>
              <span className="tabular-nums whitespace-nowrap">{order.changeFor}</span>
            </div>
          )}
        </div>

        <p className="text-center mt-2">
          {pickup ? '(COBRAR VALOR NA RETIRADA)' : '(COBRAR VALOR NA ENTREGA)'}
        </p>
      </div>

      <p className="text-center overflow-hidden whitespace-nowrap leading-none my-1.5">
        {SEPARATOR}
      </p>

      {/* Customer */}
      <div className="py-0.5 space-y-0.5">
        <p className="text-center tracking-wide mb-1.5">CLIENTE</p>
        <p>Nome: {order.customerName.toUpperCase()}</p>
        {order.customerPhone && <p>Telefone: {order.customerPhone}</p>}
        <p>Total de pedidos: {customerOrderCount}</p>
      </div>

      {/* Delivery Info */}
      <div className="mt-2 pt-1.5 border-t border-dashed border-black space-y-0.5">
        <p className="text-center tracking-wide mb-1">INFORMACOES DE ENTREGA</p>
        <p>Tipo: {pickup ? 'RETIRADA NO LOCAL' : 'ENTREGA'}</p>
        {!pickup && (
          <>
            {order.address && <p>Endereco: {order.address}</p>}
            <p>Bairro: {order.neighborhoodName}</p>
          </>
        )}
        {order.notes && <p className="mt-1">Observacoes: {order.notes}</p>}
      </div>
    </div>
  );
}
