import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Minus,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../firebase';
import type { Category, MenuItem, Order, StoreSettings } from '../../types';
import { formatBRL, generateOrderCode } from '../../utils/format';

interface AdminPOSProps {
  categories: Category[];
  menuItems: MenuItem[];
  settings: StoreSettings;
  orders: Order[];
  canWriteCloud: boolean;
  serverToken?: string | null;
  onOrderCreatedLocal: (order: Order) => void;
  onPrintOrder: (order: Order) => void;
}

interface POSCartLine {
  item: MenuItem;
  quantity: number;
}

export function AdminPOS({
  categories,
  menuItems,
  settings,
  orders,
  canWriteCloud,
  serverToken,
  onOrderCreatedLocal,
  onPrintOrder,
}: AdminPOSProps) {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [cart, setCart] = useState<POSCartLine[]>([]);
  const [discountInput, setDiscountInput] = useState('0');
  const [customerName, setCustomerName] = useState('Cliente Balcão');
  const [paymentMethod, setPaymentMethod] = useState(
    settings.paymentMethods[0] || 'PIX'
  );
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<Order | null>(null);
  const [showClosingModal, setShowClosingModal] = useState(false);
  const [openingAmount, setOpeningAmount] = useState('0');
  const [closingNotes, setClosingNotes] = useState('');
  const [closingSaved, setClosingSaved] = useState(false);
  const [feedback, setFeedback] = useState('');

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (!item.available) return false;
      if (selectedCategory !== 'all' && item.categoryId !== selectedCategory) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [menuItems, search, selectedCategory]);

  const subtotal = cart.reduce((sum, l) => sum + l.item.price * l.quantity, 0);
  const discount = Math.max(0, Math.min(subtotal, Number(discountInput.replace(',', '.')) || 0));
  const total = Math.max(0, subtotal - discount);

  const todaySummary = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayOrders = orders.filter(
      (o) => o.status !== 'cancelado' && (o.createdAt || now) >= startOfToday
    );
    let totalSales = 0;
    let cashTotal = 0;
    let pixTotal = 0;
    let cardTotal = 0;
    for (const o of todayOrders) {
      totalSales += o.total;
      const pm = o.paymentMethod.toLowerCase();
      if (pm.includes('dinheiro')) cashTotal += o.total;
      else if (pm.includes('pix')) pixTotal += o.total;
      else cardTotal += o.total;
    }
    return { count: todayOrders.length, totalSales, cashTotal, pixTotal, cardTotal };
  }, [orders]);

  const addItem = (item: MenuItem) => {
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.item.id === item.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [...prev, { item, quantity: 1 }];
    });
  };

  const updateQty = (itemId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => (l.item.id === itemId ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0)
    );
  };

  const handleFinalizeSale = async () => {
    if (cart.length === 0) return;
    setSaving(true);
    setFeedback('');
    const code = generateOrderCode();
    const orderId = `${Date.now()}-pdv-${code.toLowerCase()}`;

    const lineItems = cart.map((l) => ({
      itemId: l.item.id,
      name: l.item.name.slice(0, 100),
      quantity: l.quantity,
      unitPrice: Number(l.item.price.toFixed(2)),
      lineTotal: Number((l.item.price * l.quantity).toFixed(2)),
      optionsSummary: '',
      notes: '',
    }));

    const payload = {
      code,
      source: 'pdv' as const,
      status: 'entregue' as const,
      customerName: (customerName.trim() || 'Cliente Balcão').slice(0, 100),
      customerPhone: '',
      address: 'Balcão / Retirada',
      neighborhoodId: 'balcao',
      neighborhoodName: 'Balcão',
      deliveryFee: 0,
      discount: Number(discount.toFixed(2)),
      subtotal: Number(subtotal.toFixed(2)),
      total: Number(total.toFixed(2)),
      paymentMethod: paymentMethod.slice(0, 60),
      changeFor: '',
      notes: notes.trim().slice(0, 400),
      items: lineItems,
    };

    try {
      if (canWriteCloud) {
        await setDoc(doc(db, 'orders', orderId), {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const sendPost = async (forceRefresh = false) => {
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
            method: 'POST',
            headers,
            body: JSON.stringify({ id: orderId, ...payload }),
          });
        };

        let res = await sendPost(false);
        if (res.status === 401 && auth.currentUser) {
          res = await sendPost(true);
        }
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || 'Não foi possível registrar a venda no servidor.');
        }
      }
      const createdOrder: Order = {
        ...payload,
        id: orderId,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      onOrderCreatedLocal(createdOrder);
      setLastReceipt(createdOrder);
      setCart([]);
      setDiscountInput('0');
      setNotes('');
      setCustomerName('Cliente Balcão');
      setFeedback(`Venda #${code} registrada no caixa.`);
    } catch (error) {
      if (canWriteCloud) {
        handleFirestoreError(error, OperationType.CREATE, `orders/${orderId}`);
      } else {
        setFeedback(
          error instanceof Error
            ? `Erro: ${error.message}`
            : 'Erro ao registrar a venda no servidor.'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCloseRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWriteCloud) {
      setClosingSaved(true);
      return;
    }
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const closingId = `closing-${Date.now()}`;
    const dateLabel = new Date().toLocaleDateString('pt-BR');
    try {
      await setDoc(doc(db, 'cashClosings', closingId), {
        dateLabel,
        openingAmount: Math.max(0, Number(openingAmount.replace(',', '.')) || 0),
        totalSales: Number(todaySummary.totalSales.toFixed(2)),
        cashTotal: Number(todaySummary.cashTotal.toFixed(2)),
        pixTotal: Number(todaySummary.pixTotal.toFixed(2)),
        cardTotal: Number(todaySummary.cardTotal.toFixed(2)),
        ordersCount: todaySummary.count,
        notes: closingNotes.trim().slice(0, 400),
        closedByUid: uid,
        createdAt: serverTimestamp(),
      });
      setClosingSaved(true);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `cashClosings/${closingId}`);
    }
  };

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#faf7f2]">
            PDV — Caixa &amp; Balcão
          </h1>
          <p className="text-sm text-[#a6998f]">
            Lance vendas rápidas presenciais, aplique descontos e imprima comandas.
          </p>
        </div>

        <button
          onClick={() => {
            setClosingSaved(false);
            setShowClosingModal(true);
          }}
          className="px-4 py-2.5 rounded-xl bg-[#211815] hover:bg-[#2d211d] border border-[#3a2c26] text-xs font-semibold text-[#eab308] transition-colors cursor-pointer whitespace-nowrap"
        >
          Fechamento de caixa ({formatBRL(todaySummary.totalSales)})
        </button>
      </div>

      {feedback && (
        <div className="flex items-center justify-between gap-3 text-xs font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-4 py-3">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {feedback}
          </span>
          {lastReceipt && (
            <button
              onClick={() => onPrintOrder(lastReceipt)}
              className="inline-flex items-center gap-1.5 text-[#faf7f2] underline cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Imprimir comanda
            </button>
          )}
        </div>
      )}

      <div className="no-print grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Item picker */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#8c7e74] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar produto rápido..."
                className="w-full h-11 rounded-xl bg-[#16100e] border border-[#312520] pl-10 pr-4 text-sm text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            <button
              onClick={() => setSelectedCategory('all')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                selectedCategory === 'all'
                  ? 'bg-[#b91c1c] text-white'
                  : 'bg-[#1b1411] text-[#c7bbb1] hover:text-white'
              }`}
            >
              Todos
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  selectedCategory === cat.id
                    ? 'bg-[#b91c1c] text-white'
                    : 'bg-[#1b1411] text-[#c7bbb1] hover:text-white'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {filteredItems.map((item) => (
              <button
                key={item.id}
                onClick={() => addItem(item)}
                className="bg-[#16100e] hover:bg-[#201714] border border-[#2d221d] hover:border-[#eab308]/50 rounded-xl p-3.5 text-left transition-colors flex flex-col justify-between min-h-[104px] cursor-pointer"
              >
                <p className="text-sm font-semibold text-[#faf7f2] line-clamp-2">
                  {item.name}
                </p>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-semibold tabular-nums text-[#eab308]">
                    {formatBRL(item.price)}
                  </span>
                  <span className="w-7 h-7 rounded-lg bg-[#b91c1c] text-white flex items-center justify-center shrink-0">
                    <Plus className="w-4 h-4" />
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Right: Current POS Ticket */}
        <div className="lg:col-span-5 bg-[#16100e] border border-[#2d221d] rounded-2xl p-5 space-y-4 sticky top-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl font-bold text-[#faf7f2]">
              Comanda atual
            </h2>
            {cart.length > 0 && (
              <button
                onClick={() => setCart([])}
                className="text-xs text-[#9c8f85] hover:text-red-400 cursor-pointer"
              >
                Limpar
              </button>
            )}
          </div>

          {cart.length === 0 ? (
            <p className="text-sm text-[#8c7e74] py-8 text-center">
              Toque nos itens ao lado para montar o pedido.
            </p>
          ) : (
            <div className="max-h-60 overflow-y-auto divide-y divide-[#291f1b] pr-1">
              {cart.map(({ item, quantity }) => (
                <div key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[#faf7f2] truncate">
                      {item.name}
                    </p>
                    <p className="font-mono text-xs tabular-nums text-[#eab308]">
                      {formatBRL(item.price * quantity)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 bg-[#211815] rounded-lg p-0.5 shrink-0">
                    <button
                      onClick={() => updateQty(item.id, -1)}
                      className="w-8 h-8 flex items-center justify-center text-[#faf7f2] hover:text-[#eab308] cursor-pointer"
                    >
                      {quantity === 1 ? (
                        <Trash2 className="w-3.5 h-3.5 text-red-400" />
                      ) : (
                        <Minus className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <span className="w-6 text-center font-mono text-xs font-semibold tabular-nums">
                      {quantity}
                    </span>
                    <button
                      onClick={() => updateQty(item.id, 1)}
                      className="w-8 h-8 flex items-center justify-center text-[#faf7f2] hover:text-[#eab308] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-3 pt-3 border-t border-[#291f1b]">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#a6998f] mb-1">
                  Cliente / Mesa
                </label>
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full h-10 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-xs text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#a6998f] mb-1">
                  Desconto (R$)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={discountInput}
                  onChange={(e) => setDiscountInput(e.target.value)}
                  className="w-full h-10 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-xs font-mono text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#a6998f] mb-1">
                Pagamento
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full h-10 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-xs text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
              >
                {settings.paymentMethods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Observação opcional..."
              className="w-full h-10 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-xs text-[#faf7f2] placeholder:text-[#786b62] focus:outline-none focus:border-[#eab308]"
            />

            <div className="space-y-1 text-xs text-[#a6998f] pt-2">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatBRL(subtotal)}</span>
              </div>
              {discount > 0 && (
                <div className="flex justify-between text-emerald-400">
                  <span>Desconto</span>
                  <span className="font-mono tabular-nums">-{formatBRL(discount)}</span>
                </div>
              )}
              <div className="flex justify-between text-lg font-bold text-[#faf7f2] pt-2 border-t border-[#291f1b]">
                <span>Total</span>
                <span className="font-mono tabular-nums text-[#eab308]">
                  {formatBRL(total)}
                </span>
              </div>
            </div>

            <button
              onClick={handleFinalizeSale}
              disabled={cart.length === 0 || saving}
              className="w-full h-12 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] disabled:bg-[#33241f] disabled:text-[#86776d] text-white text-sm font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              {saving ? 'Registrando...' : 'Finalizar venda no caixa'}
            </button>
          </div>
        </div>
      </div>

      {/* Cash Closing Modal */}
      {showClosingModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowClosingModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#16100e] border border-[#312520] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-2xl font-bold text-[#faf7f2]">
                Fechamento de caixa
              </h3>
              <button
                onClick={() => setShowClosingModal(false)}
                className="p-2 text-[#a6998f] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {closingSaved ? (
              <div className="text-center py-6 space-y-3">
                <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
                <p className="text-sm font-medium text-[#faf7f2]">
                  Fechamento registrado no Firebase com sucesso!
                </p>
                <button
                  onClick={() => setShowClosingModal(false)}
                  className="px-6 py-2.5 rounded-xl bg-[#b91c1c] text-white text-sm font-semibold cursor-pointer"
                >
                  Concluir
                </button>
              </div>
            ) : (
              <form onSubmit={handleCloseRegister} className="space-y-4">
                <div className="bg-[#1d1512] rounded-xl p-4 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[#a6998f]">Pedidos válidos hoje</span>
                    <span className="font-mono font-semibold">{todaySummary.count}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#a6998f]">Dinheiro</span>
                    <span className="font-mono tabular-nums">{formatBRL(todaySummary.cashTotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#a6998f]">PIX</span>
                    <span className="font-mono tabular-nums">{formatBRL(todaySummary.pixTotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#a6998f]">Cartão</span>
                    <span className="font-mono tabular-nums">{formatBRL(todaySummary.cardTotal)}</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-[#2d221d] text-sm font-bold">
                    <span>Total do dia</span>
                    <span className="font-mono tabular-nums text-[#eab308]">
                      {formatBRL(todaySummary.totalSales)}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
                    Fundo de troco inicial (R$)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    value={openingAmount}
                    onChange={(e) => setOpeningAmount(e.target.value)}
                    className="w-full h-11 rounded-xl bg-[#1d1512] border border-[#312520] px-3 text-sm font-mono text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#d6ccc2] mb-1">
                    Observações do fechamento
                  </label>
                  <textarea
                    value={closingNotes}
                    onChange={(e) => setClosingNotes(e.target.value)}
                    rows={2}
                    placeholder="Ex: sangria, diferença de troco..."
                    className="w-full rounded-xl bg-[#1d1512] border border-[#312520] px-3 py-2 text-sm text-[#faf7f2] focus:outline-none focus:border-[#eab308]"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full h-11 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-sm font-semibold cursor-pointer"
                >
                  Confirmar fechamento
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
