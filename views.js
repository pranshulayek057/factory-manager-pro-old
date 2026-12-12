import { renderOverview } from './v_overview.js';
import { renderWorkers } from './v_workers.js';
import { renderAttendance } from './v_attendance.js';
import { renderProduction } from './v_production.js';
import { renderPayments } from './v_payments.js';
import { renderFactory, renderPersonal } from './v_expenses.js';
import { renderReports } from './v_reports.js';
import { renderSettings } from './v_settings.js';

export const VIEWS = {
  overview: { render: renderOverview },
  workers: { render: renderWorkers },
  attendance: { render: renderAttendance },
  production: { render: renderProduction },
  payments: { render: renderPayments },
  factory: { render: renderFactory },
  personal: { render: renderPersonal },
  reports: { render: renderReports },
  settings: { render: renderSettings },
};

export const NAV = [
  { id: 'overview', icon: '🏠', label: 'nav_overview', short: 'nav_home', bottom: true },
  { id: 'workers', icon: '👷', label: 'nav_workers' },
  { id: 'attendance', icon: '🗓️', label: 'nav_attendance', bottom: true },
  { id: 'production', icon: '🧵', label: 'nav_production', bottom: true },
  { id: 'payments', icon: '💸', label: 'nav_payments', short: 'nav_pay', bottom: true },
  { id: 'factory', icon: '🏭', label: 'nav_factory' },
  { id: 'personal', icon: '👛', label: 'nav_personal' },
  { id: 'reports', icon: '📊', label: 'nav_reports' },
  { id: 'settings', icon: '⚙️', label: 'nav_settings' },
];
