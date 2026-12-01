import { useTheme, setTheme } from '../theme.js';
import { Moon, Sun } from 'lucide-react';

function DashboardThemeToggle() {
  const theme = useTheme();
  const nextTheme = theme === 'light' ? 'dark' : 'light';
  return <button
    type="button"
    className="theme-toggle"
    aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
    title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
    aria-pressed={theme === 'dark'}
    onClick={() => setTheme(nextTheme)}
  >
    {theme === 'light' ? <Moon size={17} aria-hidden="true" /> : <Sun size={17} aria-hidden="true" />}
  </button>;
}

export default DashboardThemeToggle;