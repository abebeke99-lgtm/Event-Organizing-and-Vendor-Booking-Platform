import { CreditCard, ClipboardList, TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export default function AdminReportsCharts({ overview }) {
  const revenueByPeriod = new Map();
  for (const item of overview?.charts?.revenue || []) {
    if (!revenueByPeriod.has(item.period)) revenueByPeriod.set(item.period, { period: item.period });
    revenueByPeriod.get(item.period)[item.currency] = Number(item.total || 0);
  }
  const revenueCurrencies = [...new Set((overview?.charts?.revenue || []).map((item) => item.currency))];

  return (
    <div className="reports-chart-grid">
      <section className="panel reports-chart-card">
        <div className="reports-section-heading"><div><h2>Registrations over time</h2><p>New user accounts during the selected range</p></div><TrendingUp size={18}/></div>
        {(overview.charts?.registrations || []).some((item) => Number(item.total) > 0)
          ? <div className="reports-chart"><ResponsiveContainer width="100%" height="100%">
            <LineChart data={overview.charts.registrations} margin={{ top: 12, right: 12, left: -16, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--theme-border)"/>
              <XAxis dataKey="period" minTickGap={24} tick={{ fill: 'var(--theme-muted)', fontSize: 10 }}/>
              <YAxis allowDecimals={false} tick={{ fill: 'var(--theme-muted)', fontSize: 10 }}/>
              <Tooltip/>
              <Line type="monotone" dataKey="total" name="Registrations" stroke="var(--theme-primary)" strokeWidth={2.5} dot={false}/>
            </LineChart>
          </ResponsiveContainer></div>
          : <div className="reports-chart-empty">No registrations in this date range.</div>}
      </section>
      <section className="panel reports-chart-card">
        <div className="reports-section-heading"><div><h2>Bookings over time</h2><p>Bookings created during the selected range</p></div><ClipboardList size={18}/></div>
        {(overview.charts?.bookings || []).some((item) => Number(item.total) > 0)
          ? <div className="reports-chart"><ResponsiveContainer width="100%" height="100%">
            <BarChart data={overview.charts.bookings} margin={{ top: 12, right: 12, left: -16, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--theme-border)"/>
              <XAxis dataKey="period" minTickGap={24} tick={{ fill: 'var(--theme-muted)', fontSize: 10 }}/>
              <YAxis allowDecimals={false} tick={{ fill: 'var(--theme-muted)', fontSize: 10 }}/>
              <Tooltip/>
              <Bar dataKey="total" name="Bookings" fill="var(--theme-success)" radius={[4, 4, 0, 0]}/>
            </BarChart>
          </ResponsiveContainer></div>
          : <div className="reports-chart-empty">No bookings in this date range.</div>}
      </section>
      {overview.revenue && <section className="panel reports-chart-card reports-revenue-chart">
        <div className="reports-section-heading"><div><h2>Revenue over time</h2><p>Successful payments, adjusted for successful refunds</p></div><CreditCard size={18}/></div>
        {revenueCurrencies.length
          ? <div className="reports-chart"><ResponsiveContainer width="100%" height="100%">
            <LineChart data={[...revenueByPeriod.values()]} margin={{ top: 12, right: 12, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--theme-border)"/>
              <XAxis dataKey="period" minTickGap={24} tick={{ fill: 'var(--theme-muted)', fontSize: 10 }}/>
              <YAxis tick={{ fill: 'var(--theme-muted)', fontSize: 10 }}/>
              <Tooltip/>
              <Legend/>
              {revenueCurrencies.map((code, index) => <Line
                key={code}
                type="monotone"
                dataKey={code}
                name={code}
                stroke={['var(--theme-primary)', 'var(--theme-success)', 'var(--theme-primary-hover)'][index % 3]}
                strokeWidth={2.5}
                dot={false}
                connectNulls
              />)}
            </LineChart>
          </ResponsiveContainer></div>
          : <div className="reports-chart-empty">No recognized-currency revenue in this date range.</div>}
      </section>}
    </div>
  );
}
