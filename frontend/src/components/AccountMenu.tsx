import { useNavigate } from 'react-router-dom';
import { BookOpen, ChevronDown, LogOut, Settings } from 'lucide-react';
import { Button, Menu, MenuItem, MenuTrigger, Popover, Separator } from 'react-aria-components';
import { useOptionalSession } from '../features/session/session-context';

function initials(name?: string | null) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() ?? '').join('') || 'VW';
}

export function AccountMenu() {
  const session = useOptionalSession();
  const navigate = useNavigate();
  if (!session) return null;
  const { state, signOut } = session;
  if (state.kind !== 'authenticated') return null;
  const { user } = state;

  return (
    <MenuTrigger>
      <Button className="account-trigger">
        <span className="account-avatar" aria-hidden="true">
          {initials(user.displayName)}
        </span>
        <span className="account-identity">
          Signed in as <strong>{user.displayName}</strong>
        </span>
        <span className="sr-only"> (@{user.username}, account menu)</span>
        <ChevronDown size={13} className="account-chevron" aria-hidden="true" />
      </Button>
      <Popover placement="bottom end" className="menu-popover">
        <div className="menu-identity-head">
          <div className="menu-identity-name">{user.displayName}</div>
          <div className="menu-identity-handle">@{user.username}</div>
        </div>
        <Separator className="menu-separator" />
        <Menu
          className="menu"
          onAction={(key) => {
            if (key === 'settings') navigate('/settings');
            if (key === 'architecture') navigate('/architecture');
            if (key === 'sign-out') {
              void signOut().then(() => navigate('/login'));
            }
          }}
        >
          <MenuItem id="settings" className="menu-item">
            <Settings size={16} aria-hidden="true" />
            Account settings
          </MenuItem>
          <MenuItem id="architecture" className="menu-item">
            <BookOpen size={16} aria-hidden="true" />
            Architecture
          </MenuItem>
          <Separator className="menu-separator" />
          <MenuItem id="sign-out" className="menu-item">
            <LogOut size={16} aria-hidden="true" />
            Sign out
          </MenuItem>
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}
