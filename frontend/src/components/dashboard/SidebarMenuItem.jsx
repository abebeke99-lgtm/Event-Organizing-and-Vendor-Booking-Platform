import React from 'react';
import { LayoutDashboard, Users, CalendarDays, Bookmark, Wallet, Bell, Settings, BadgeCheck, BriefcaseBusiness, Search, BookOpen, Mail, CreditCard, Users as Users2, UserRoundCog, PanelLeftOpen, PanelLeftClose, BookOpen as BookOpen2 } from 'lucide-react';

const dashboardMenuIcons = {
  overview: LayoutDashboard,
  users: Users,
  vendors: BriefcaseBusiness,
  services: Search,
  categories: Tags,
  bookings: ClipboardList,
  history: History,
  events: CalendarDays,
  calendar: CalendarRange,
  guests: Users2,
  favorites: Heart,
  'saved-services': Bookmark,
  quotations: MessageSquareWarning,
  payments: Wallet,
  messages: MessageSquareWarning,
  reviews: Star,
  notifications: Bell,
  profile: UserRound,
  account: UserRound,
  settings: Settings,
  verification: BadgeCheck,
  'add-edit-services': BriefcaseBusiness,
  'manage-quotations': FileText,
  pricing: CreditCard,
  availability: CalendarCheck,
  requests: ClipboardList,
  confirmed: CircleCheck,
  reports: ChartNoAxesCombined,
  budget: Calculator,
  inbox: Inbox,
  messagesSquare: MessagesSquare,
  walletCards: WalletCards,
  userRoundCog: UserRoundCog,
};

function SidebarMenuItem({ id, label, icon, badgeCount, onNavigate, disabled, activePage }) {
  const IconComponent = dashboardMenuIcons[id] || dashboardMenuIcons[icon] || LayoutDashboard;

  return (
    <button
      key={id}
      className={`nav-item ${activePage === id ? 'active' : ''}`}
      title={label}
      data-tooltip={label}
      aria-label={label}
      aria-current=${activePage === id ? 'page' : undefined}
      onClick={() => onNavigate(id)}
      disabled={disabled}
    >
      <IconComponent size={18} className="mr-2"/>
      <span>{label}</span>
      {badgeCount > 0 && <span className="nav-item-badge" aria-label={`${badgeCount} unread`}>{badgeCount}</span>}
    </button>
  );
}

export default SidebarMenuItem;