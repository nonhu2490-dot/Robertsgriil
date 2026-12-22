import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  MessageCircle,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import type { CartItem, Neighborhood, Order, StoreSettings } from '../types';
import {
  buildWhatsAppOrderUrl,
  formatBRL,
  generateOrderCode,
} from '../utils/format';

interface CartDrawerProps {
  open: boolean;
  onClose: () => void;
  cart: CartItem[];
  onUpdateQty: (cartKey: string, delta: number) => void;
  onRemoveItem: (cartKey: string) => void;
  onClearCart: () => void;
  neighborhoods: Neighborhood[];
  settings: StoreSettings;
}

type Step = 'cart' | 'checkout' | 'success';

export function CartDrawer({
  open,
  onClose,
  cart,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  neighborhoods,
  settings,
}: CartDrawerProps) {
  const [step, setStep] = useState<Step>('cart');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [address, setAddress] = useState('');
  const [neighborhoodId, setNeighborhoodId] = useState('');
  const [neighborhoodSearch, setNeighborhoodSearch] = useState('');
  const [paymentMethod, setPaymentMethod] = useState(
    settings.paymentMethods[0] || 'PIX'
  );
  const [changeFor, setChangeFor] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [completedOrder, setCompletedOrder] = useState<{
    order: Omit<Order, 'id' | 'createdAt' | 'updatedAt'>;
    whatsappUrl: string;
  } | null>(null);

  const activeNeighborhoods = useMemo(
    () =>
      neighborhoods
        .filter((h) => h.active)
        .filter((h) =>
          h.name
            .toLowerCase()
            .includes(neighborhoodSearch.trim().toLowerCase())
        ),
    [neighborhoods, neighborhoodSearch]
  );

  const selectedNeighborhood = neighborhoods.find((h) => h.id === neighborhoodId);
  const subtotal = cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const deliveryFee = selectedNeighborhood ? selectedNeighborhood.fee : 0;
  const total = subtotal + deliveryFee;
  const belowMinOrder = subtotal < settings.minOrder;

  if (!open) return null;

  const handleClose = () => {
    if (step === 'success') {
      setStep('cart');
      setCompletedOrder(null);
    }
    onClose();
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (cart.length === 0) {
      setFormError('Seu carrinho está vazio.');
      return;
    }
    if (belowMinOrder) {
      setFormError(`O pedido mínimo é ${formatBRL(settings.minOrder)}.`);
      return;
    }
    if (!customerName.trim()) {
      setFormError('Informe seu nome completo.');
      return;
    }
    if (!customerPhone.trim() || customerPhone.replace(/\D/g, '').length < 8) {
      setFormError('Informe um telefone/WhatsApp válido.');
      return;
    }
    if (!address.trim()) {
      setFormError('Informe o endereço completo (rua, número e referência).');
      return;
    }
    if (!selectedNeighborhood) {
      setFormError('Selecione o seu bairro em Cacoal.');
      return;
    }

    setSubmitting(true);

    const code = generateOrderCode();
    const orderItems = cart.slice(0, 40).map((ci) => ({
      itemId: ci.itemId,
      name: ci.name.slice(0, 100),
      quantity: ci.quantity,
      unitPrice: Number(ci.unitPrice.toFixed(2)),
      lineTotal: Number((ci.unitPrice * ci.quantity).toFixed(2)),
      optionsSummary: ci.selectedOptions.map((o) => o.label).join(', ').slice(0, 200),
      notes: ci.notes ? ci.notes.slice(0, 160) : '',
    }));

    const safeSubtotal = Number(subtotal.toFixed(2));
    const safeFee = Number(deliveryFee.toFixed(2));
    const safeTotal = Number((safeSubtotal + safeFee).toFixed(2));

    const orderPayload: Omit<Order, 'id' | 'createdAt' | 'updatedAt'> = {
      code,
      source: 'delivery',
      status: 'recebido',
      customerName: customerName.trim().slice(0, 100),
      customerPhone: customerPhone.trim().slice(0, 30),
      address: address.trim().slice(0, 240),
      neighborhoodId: selectedNeighborhood.id,
      neighborhoodName: selectedNeighborhood.name.slice(0, 100),
      deliveryFee: safeFee,
      discount: 0,
      subtotal: safeSubtotal,
      total: safeTotal,
      paymentMethod: (paymentMethod || settings.paymentMethods[0] || 'PIX').slice(0, 60),
      changeFor: paymentMethod.toLowerCase().includes('dinheiro')
        ? changeFor.trim().slice(0, 30)
        : '',
      notes: notes.trim().slice(0, 400),
      items: orderItems,
    };

    const whatsappUrl = buildWhatsAppOrderUrl(orderPayload, settings);

    const orderId = `${Date.now()}-${code.toLowerCase()}`;
    try {
      await setDoc(doc(db, 'orders', orderId), {
        ...orderPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      // Never block the customer's WhatsApp order if they are offline or on weak 3G
      console.warn('Pedido enviado para WhatsApp (offline/sync pendente):', err);
    }

    fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: orderId, ...orderPayload }),
    }).catch(() => {});

    setCompletedOrder({ order: orderPayload, whatsappUrl });
    onClearCart();
    setStep('success');
    setSubmitting(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-md h-full flex flex-col bg-[#16100e] border-l border-[#312520] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="shrink-0 h-16 px-5 border-b border-[#2a201b] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {step === 'checkout' && (
              <button
                onClick={() => setStep('cart')}
                aria-label="Voltar ao carrinho"
                className="p-2 -ml-2 rounded-lg text-[#a6998f] hover:text-[#faf7f2] cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <h2 className="font-display text-2xl font-bold text-[#faf7f2] tracking-tight truncate">
              {step === 'cart'
                ? 'Seu pedido'
                : step === 'checkout'
                ? 'Finalizar entrega'
                : 'Pedido confirmado'}
            </h2>
          </div>

          <button
            onClick={handleClose}
            aria-label="Fechar carrinho"
            className="p-2 rounded-lg text-[#a6998f] hover:text-[#faf7f2] hover:bg-[#241a16] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        {step === 'cart' && (
          <>
            <div className="flex-1 overflow-y-auto px-5 py-4">
              {cart.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center py-12">
                  <ShoppingBag className="w-12 h-12 text-[#54463e] mb-4 stroke-[1.4]" />
                  <p className="font-display text-2xl font-bold text-[#faf7f2]">
                    Carrinho vazio
                  </p>
                  <p className="mt-2 text-sm text-[#a6998f] max-w-xs">
                    Escolha espetinhos na brasa, lanches artesanais ou a nossa Alcatrina para começar seu pedido.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[#2a201b]">
                  {cart.map((item) => (
                    <div key={item.cartKey} className="py-4 flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-[#faf7f2]">
                          {item.name}
                        </p>
                        {item.selectedOptions.length > 0 && (
                          <p className="mt-1 text-xs text-[#a6998f] leading-relaxed">
                            {item.selectedOptions.map((o) => o.label).join(' · ')}
                          </p>
                        )}
                        {item.notes && (
                          <p className="mt-1 text-xs text-[#eab308]/90 italic">
                            Obs: {item.notes}
                          </p>
                        )}
                        <p className="mt-2 font-mono text-sm font-semibold tabular-nums text-[#eab308]">
                          {formatBRL(item.unitPrice * item.quantity)}
                        </p>
                      </div>

                      <div className="flex flex-col items-end gap-2 shrink-0">
                        <div className="flex items-center bg-[#211815] border border-[#312520] rounded-lg">
                          <button
                            onClick={() => onUpdateQty(item.cartKey, -1)}
                            aria-label="Remover uma unidade"
                            className="w-9 h-9 flex items-center justify-center text-[#faf7f2] hover:text-[#eab308] cursor-pointer"
                          >
                            {item.quantity === 1 ? (
                              <Trash2 className="w-3.5 h-3.5 text-red-400" />
                            ) : (
                              <Minus className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <span className="w-7 text-center font-mono text-xs font-semibold tabular-nums">
                            {item.quantity}
                          </span>
                          <button
                            onClick={() => onUpdateQty(item.cartKey, 1)}
                            aria-label="Adicionar uma unidade"
                            className="w-9 h-9 flex items-center justify-center text-[#faf7f2] hover:text-[#eab308] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <button
                          onClick={() => onRemoveItem(item.cartKey)}
                          className="text-[11px] text-[#9c8f85] hover:text-red-400 transition-colors cursor-pointer"
                        >
                          Remover
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {cart.length > 0 && (
              <div className="shrink-0 p-5 border-t border-[#2a201b] bg-[#140e0c] space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-[#a6998f]">Subtotal</span>
                  <span className="font-mono font-semibold tabular-nums text-[#faf7f2]">
                    {formatBRL(subtotal)}
                  </span>
                </div>
                <p className="text-xs text-[#9c8f85]">
                  Entrega estimada: {settings.deliveryTimeMin}–{settings.deliveryTimeMax} min · Taxa definida ao escolher o bairro.
                </p>
                {belowMinOrder && (
                  <p className="text-xs font-medium text-amber-300">
                    Faltam {formatBRL(settings.minOrder - subtotal)} para atingir o pedido mínimo de {formatBRL(settings.minOrder)}.
                  </p>
                )}
                <button
                  disabled={belowMinOrder}
                  onClick={() => {
                    setFormError('');
                    setStep('checkout');
                  }}
                  className="w-full h-12 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] disabled:bg-[#3a2824] disabled:text-[#8f7f75] text-white text-sm font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  Continuar para entrega
                </button>
              </div>
            )}
          </>
        )}

        {step === 'checkout' && (
          <form onSubmit={handleSubmitOrder} className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#d6ccc2] mb-1.5">
                  Nome completo *
                </label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Ex: Maria Oliveira"
                  className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#d6ccc2] mb-1.5">
                  Telefone / WhatsApp *
                </label>
                <input
                  type="tel"
                  required
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="(69) 99999-9999"
                  className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#d6ccc2] mb-1.5">
                  Endereço completo (rua, número, complemento) *
                </label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Rua, nº, casa/apto, ponto de referência"
                  className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#d6ccc2] mb-1.5">
                  Bairro (Cacoal - RO) *
                </label>
                <div className="relative mb-2">
                  <Search className="w-4 h-4 text-[#8c7e74] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={neighborhoodSearch}
                    onChange={(e) => setNeighborhoodSearch(e.target.value)}
                    placeholder="Buscar bairro..."
                    className="w-full h-10 rounded-xl bg-[#1d1512] border border-[#312520] pl-9 pr-3 text-xs text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
                  />
                </div>
                <select
                  required
                  value={neighborhoodId}
                  onChange={(e) => setNeighborhoodId(e.target.value)}
                  className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-sm text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                >
                  <option value="">Selecione seu bairro...</option>
                  {activeNeighborhoods.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name} — {h.fee === 0 ? 'Entrega grátis' : formatBRL(h.fee)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#d6ccc2] mb-2">
                  Forma de pagamento *
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {settings.paymentMethods.map((method) => {
                    const active = paymentMethod === method;
                    return (
                      <button
                        key={method}
                        type="button"
                        onClick={() => setPaymentMethod(method)}
                        className={`w-full px-3.5 py-3 rounded-xl border text-left text-sm font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#2a1714] border-[#b91c1c] text-[#faf7f2]'
                            : 'bg-[#1d1512] border-[#312520] text-[#c7bbb1] hover:border-[#4d3b32]'
                        }`}
                      >
                        {method}
                      </button>
                    );
                  })}
                </div>
              </div>

              {paymentMethod.toLowerCase().includes('dinheiro') && (
                <div>
                  <label className="block text-xs font-semibold text-[#d6ccc2] mb-1.5">
                    Precisa de troco para quanto? (opcional)
                  </label>
                  <input
                    type="text"
                    value={changeFor}
                    onChange={(e) => setChangeFor(e.target.value)}
                    placeholder="Ex: R$ 50,00 ou R$ 100,00"
                    className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 text-sm text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#d6ccc2] mb-1.5">
                  Observações gerais do pedido
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  maxLength={350}
                  placeholder="Ex: tocar a campainha, enviar talheres..."
                  className="w-full rounded-xl bg-[#1d1512] border border-[#312520] px-3.5 py-2.5 text-sm text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
                />
              </div>

              {formError && (
                <p className="text-sm font-medium text-red-400">{formError}</p>
              )}
            </div>

            <div className="shrink-0 p-5 border-t border-[#2a201b] bg-[#140e0c] space-y-2.5">
              <div className="flex justify-between text-xs text-[#a6998f]">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatBRL(subtotal)}</span>
              </div>
              <div className="flex justify-between text-xs text-[#a6998f]">
                <span>Taxa de entrega</span>
                <span className="font-mono tabular-nums">
                  {selectedNeighborhood
                    ? deliveryFee === 0
                      ? 'Grátis'
                      : formatBRL(deliveryFee)
                    : '—'}
                </span>
              </div>
              <div className="flex justify-between text-base font-bold text-[#faf7f2] pt-2 border-t border-[#2a201b]">
                <span>Total</span>
                <span className="font-mono tabular-nums text-[#eab308]">
                  {formatBRL(total)}
                </span>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-12 rounded-xl bg-[#15803d] hover:bg-[#166534] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <MessageCircle className="w-4 h-4" />
                {submitting ? 'Registrando pedido...' : 'Finalizar e enviar no WhatsApp'}
              </button>
            </div>
          </form>
        )}

        {step === 'success' && completedOrder && (
          <div className="flex-1 overflow-y-auto px-5 py-8 flex flex-col items-center text-center">
            <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center mb-4">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <h3 className="font-display text-3xl font-bold text-[#faf7f2]">
              Pedido #{completedOrder.order.code}
            </h3>
            <p className="mt-2 text-sm text-[#c7bbb1] max-w-xs leading-relaxed">
              Seu pedido foi registrado com sucesso! Toque no botão abaixo para enviar o resumo pronto no WhatsApp do {settings.name}.
            </p>

            <div className="mt-6 w-full bg-[#1d1512] border border-[#312520] rounded-2xl p-4 text-left space-y-2 text-xs text-[#d6ccc2]">
              <div className="flex justify-between">
                <span className="text-[#9c8f85]">Cliente</span>
                <span className="font-medium text-[#faf7f2]">
                  {completedOrder.order.customerName}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#9c8f85]">Bairro</span>
                <span className="font-medium text-[#faf7f2]">
                  {completedOrder.order.neighborhoodName}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#9c8f85]">Pagamento</span>
                <span className="font-medium text-[#faf7f2]">
                  {completedOrder.order.paymentMethod}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-[#312520] text-sm font-bold">
                <span>Total</span>
                <span className="font-mono tabular-nums text-[#eab308]">
                  {formatBRL(completedOrder.order.total)}
                </span>
              </div>
            </div>

            <a
              href={completedOrder.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-6 w-full h-12 rounded-xl bg-[#15803d] hover:bg-[#166534] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              Enviar pedido pelo WhatsApp
            </a>

            <button
              onClick={handleClose}
              className="mt-3 w-full h-11 rounded-xl border border-[#312520] hover:bg-[#211815] text-sm font-medium text-[#d6ccc2] transition-colors cursor-pointer"
            >
              Voltar ao cardápio
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
