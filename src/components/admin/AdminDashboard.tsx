import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Database, RefreshCw } from 'lucide-react';
import type { Order } from '../../types';
import { formatBRL, formatFriendlyError } from '../../utils/format';

interface AdminDashboardProps {
  orders: Order[];
  syncedFromCloud: boolean;
  onSyncSeed: () => Promise<void>;
}

export function AdminDashboard({
  orders,
  syncedFromCloud,
  onSyncSeed,
}: AdminDashboardProps) {
  const [syncing, setSyncing] = useState(false);
  const [confirmSeed, setConfirmSeed] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const metrics = useMemo(() => {
    const validOrders = orders.filter((o) => o.status !== 'cancelado');
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    let todaySales = 0;
    let weekSales = 0;
    let monthSales = 0;
    let activeOrders = 0;

    const productCount = new Map<string, { name: string; qty: number; revenue: number }>();
    const dayMap = new Map<string, number>();

    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
      const key = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
      dayMap.set(key, 0);
    }

    for (const o of orders) {
      if (['recebido', 'preparando', 'saiu_entrega'].includes(o.status)) {
        activeOrders++;
      }
    }

    for (const o of validOrders) {
      const created = o.createdAt || now;
      if (created >= startOfToday) todaySales += o.total;
      if (created >= startOfWeek) weekSales += o.total;
      if (created >= startOfMonth) monthSales += o.total;

      const dayKey = created.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
      if (dayMap.has(dayKey)) {
        dayMap.set(dayKey, (dayMap.get(dayKey) || 0) + o.total);
      }

      for (const item of o.items || []) {
        const cur = productCount.get(item.name) || { name: item.name, qty: 0, revenue: 0 };
        cur.qty += item.quantity;
        cur.revenue += item.lineTotal;
        productCount.set(item.name, cur);
      }
    }

    const avgTicket = validOrders.length > 0 ? monthSales / validOrders.length : 0;
    const topProducts = Array.from(productCount.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 6);

    const chartData = Array.from(dayMap.entries()).map(([day, total]) => ({
      day,
      total: Number(total.toFixed(2)),
    }));

    return {
      todaySales,
      weekSales,
      monthSales,
      activeOrders,
      totalOrders: validOrders.length,
      avgTicket,
      topProducts,
      chartData,
    };
  }, [orders]);

  const handleSeed = async () => {
    if (!confirmSeed) {
      setConfirmSeed(true);
      window.setTimeout(() => setConfirmSeed(false), 5000);
      return;
    }
    setConfirmSeed(false);
    setSyncing(true);
    setSyncFeedback(null);
    try {
      await onSyncSeed();
      setSyncFeedback({
        type: 'success',
        text: 'Cardápio, configurações e bairros padrão foram restaurados e salvos.',
      });
    } catch (err) {
      setSyncFeedback({
        type: 'error',
        text: formatFriendlyError(
          err,
          'Não foi possível sincronizar. Verifique se sua conta tem permissão de administrador.'
        ),
      });
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#faf7f2]">
            Resumo de vendas
          </h1>
          <p className="text-sm text-[#a6998f]">
            Acompanhamento em tempo real de delivery e balcão (PDV).
          </p>
        </div>

        <button
          type="button"
          onClick={handleSeed}
          disabled={syncing}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 ${
            confirmSeed
              ? 'bg-red-600 hover:bg-red-700 border-red-500 text-white'
              : 'bg-[#211815] hover:bg-[#2c201c] border-[#3a2c26] text-[#eab308]'
          }`}
        >
          {syncing ? (
            <RefreshCw className="w-4 h-4 animate-spin" />
          ) : (
            <Database className="w-4 h-4" />
          )}
          {confirmSeed
            ? 'Confirmar restauração padrão?'
            : syncedFromCloud
            ? 'Restaurar base padrão'
            : 'Publicar cardápio padrão na nuvem'}
        </button>
      </div>

      {syncFeedback && (
        <p
          className={`text-xs font-medium rounded-xl px-4 py-3 border ${
            syncFeedback.type === 'error'
              ? 'text-red-300 bg-red-500/10 border-red-500/30'
              : 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25'
          }`}
        >
          {syncFeedback.text}
        </p>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5">
          <p className="text-xs text-[#a6998f]">Vendas hoje</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#eab308]">
            {formatBRL(metrics.todaySales)}
          </p>
        </div>
        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5">
          <p className="text-xs text-[#a6998f]">Últimos 7 dias</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#faf7f2]">
            {formatBRL(metrics.weekSales)}
          </p>
        </div>
        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5">
          <p className="text-xs text-[#a6998f]">Vendas no mês</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#faf7f2]">
            {formatBRL(metrics.monthSales)}
          </p>
        </div>
        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5">
          <p className="text-xs text-[#a6998f]">Pedidos ativos · Ticket médio</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#faf7f2]">
            {metrics.activeOrders}{' '}
            <span className="text-sm font-normal text-[#a6998f]">
              · {formatBRL(metrics.avgTicket)}
            </span>
          </p>
        </div>
      </div>

      {/* Chart + Top Products */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-[#16100e] border border-[#2d221d] rounded-2xl p-5">
          <h2 className="font-display text-xl font-bold text-[#faf7f2] mb-4">
            Faturamento — últimos 7 dias
          </h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics.chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#2c211c" vertical={false} />
                <XAxis dataKey="day" stroke="#9c8f85" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis
                  stroke="#9c8f85"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `R$${v}`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#1b1310',
                    border: '1px solid #3a2c26',
                    borderRadius: '10px',
                    color: '#faf7f2',
                  }}
                  formatter={(value: unknown) => [formatBRL(Number(value) || 0), 'Vendas']}
                />
                <Bar dataKey="total" fill="#b91c1c" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5">
          <h2 className="font-display text-xl font-bold text-[#faf7f2] mb-4">
            Mais vendidos
          </h2>
          {metrics.topProducts.length === 0 ? (
            <p className="text-sm text-[#9c8f85] py-8 text-center">
              Os itens mais pedidos aparecerão aqui assim que houver vendas registradas.
            </p>
          ) : (
            <div className="divide-y divide-[#291f1b]">
              {metrics.topProducts.map((p) => (
                <div key={p.name} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#faf7f2] truncate">{p.name}</p>
                    <p className="text-xs text-[#9c8f85] tabular-nums">{p.qty} unid.</p>
                  </div>
                  <span className="font-mono text-sm font-semibold tabular-nums text-[#eab308] shrink-0">
                    {formatBRL(p.revenue)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
