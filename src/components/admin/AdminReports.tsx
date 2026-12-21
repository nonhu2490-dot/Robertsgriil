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
import { Download, Printer } from 'lucide-react';
import type { Order } from '../../types';
import { exportOrdersToCSV, formatBRL } from '../../utils/format';

interface AdminReportsProps {
  orders: Order[];
}

export function AdminReports({ orders }: AdminReportsProps) {
  const [period, setPeriod] = useState<'today' | '7d' | '30d' | 'all'>('30d');

  const filtered = useMemo(() => {
    const now = new Date();
    return orders.filter((o) => {
      if (o.status === 'cancelado') return false;
      const d = o.createdAt || now;
      if (period === 'today') {
        return d >= new Date(now.getFullYear(), now.getMonth(), now.getDate());
      }
      if (period === '7d') {
        return d >= new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      }
      if (period === '30d') {
        return d >= new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      }
      return true;
    });
  }, [orders, period]);

  const breakdown = useMemo(() => {
    let revenue = 0;
    const byPayment = new Map<string, { name: string; total: number; count: number }>();
    const byNeighborhood = new Map<string, { name: string; total: number; count: number }>();

    for (const o of filtered) {
      revenue += o.total;

      const pm = byPayment.get(o.paymentMethod) || {
        name: o.paymentMethod,
        total: 0,
        count: 0,
      };
      pm.total += o.total;
      pm.count += 1;
      byPayment.set(o.paymentMethod, pm);

      const hood = byNeighborhood.get(o.neighborhoodName) || {
        name: o.neighborhoodName,
        total: 0,
        count: 0,
      };
      hood.total += o.total;
      hood.count += 1;
      byNeighborhood.set(o.neighborhoodName, hood);
    }

    return {
      revenue,
      count: filtered.length,
      avgTicket: filtered.length > 0 ? revenue / filtered.length : 0,
      byPayment: Array.from(byPayment.values()).sort((a, b) => b.total - a.total),
      byNeighborhood: Array.from(byNeighborhood.values())
        .sort((a, b) => b.total - a.total)
        .slice(0, 10),
    };
  }, [filtered]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-3xl font-bold text-[#faf7f2]">
            Relatórios financeiros
          </h1>
          <p className="text-sm text-[#a6998f]">
            Analise vendas por período, forma de pagamento e bairro.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => exportOrdersToCSV(filtered, `relatorio-roberts-grill-${period}.csv`)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#211815] hover:bg-[#2c201c] border border-[#3a2c26] text-xs font-semibold text-[#eab308] cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Exportar CSV
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-xs font-semibold text-white cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Imprimir / PDF
          </button>
        </div>
      </div>

      {/* Period selector */}
      <div className="flex items-center gap-2 no-print">
        {(
          [
            ['today', 'Hoje'],
            ['7d', '7 dias'],
            ['30d', '30 dias'],
            ['all', 'Todo período'],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            onClick={() => setPeriod(val)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              period === val
                ? 'bg-[#b91c1c] text-white'
                : 'bg-[#1b1411] text-[#c7bbb1] hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5">
          <p className="text-xs text-[#a6998f]">Receita total</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#eab308]">
            {formatBRL(breakdown.revenue)}
          </p>
        </div>
        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5">
          <p className="text-xs text-[#a6998f]">Pedidos concluídos / ativos</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#faf7f2]">
            {breakdown.count}
          </p>
        </div>
        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5">
          <p className="text-xs text-[#a6998f]">Ticket médio</p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#faf7f2]">
            {formatBRL(breakdown.avgTicket)}
          </p>
        </div>
      </div>

      {/* Breakdown tables & chart */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5">
          <h2 className="font-display text-xl font-bold text-[#faf7f2] mb-4">
            Por forma de pagamento
          </h2>
          {breakdown.byPayment.length === 0 ? (
            <p className="text-sm text-[#9c8f85] py-6 text-center">Sem vendas no período.</p>
          ) : (
            <div className="h-56 w-full mb-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={breakdown.byPayment}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#2c211c" vertical={false} />
                  <XAxis dataKey="name" stroke="#9c8f85" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="#9c8f85" fontSize={11} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#1b1310',
                      border: '1px solid #3a2c26',
                      borderRadius: '10px',
                      color: '#faf7f2',
                    }}
                    formatter={(value: unknown) => [formatBRL(Number(value) || 0), 'Total']}
                  />
                  <Bar dataKey="total" fill="#eab308" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="divide-y divide-[#291f1b] text-xs">
            {breakdown.byPayment.map((p) => (
              <div key={p.name} className="py-2.5 flex justify-between">
                <span className="text-[#d6ccc2]">
                  {p.name} · <span className="text-[#9c8f85]">{p.count} pedidos</span>
                </span>
                <span className="font-mono font-semibold tabular-nums text-[#eab308]">
                  {formatBRL(p.total)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#16100e] border border-[#2d221d] rounded-2xl p-5">
          <h2 className="font-display text-xl font-bold text-[#faf7f2] mb-4">
            Top bairros (Cacoal / Balcão)
          </h2>
          {breakdown.byNeighborhood.length === 0 ? (
            <p className="text-sm text-[#9c8f85] py-6 text-center">Sem vendas no período.</p>
          ) : (
            <div className="divide-y divide-[#291f1b] text-xs">
              {breakdown.byNeighborhood.map((h) => (
                <div key={h.name} className="py-3 flex justify-between items-center gap-3">
                  <div>
                    <p className="text-sm font-medium text-[#faf7f2]">{h.name}</p>
                    <p className="text-[#9c8f85]">{h.count} pedido(s)</p>
                  </div>
                  <span className="font-mono text-sm font-semibold tabular-nums text-[#eab308]">
                    {formatBRL(h.total)}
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
