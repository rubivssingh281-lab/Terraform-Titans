import React from 'react';
import { NavTab } from '../types';
import { USER_AVATAR_URL } from '../data';

interface HeaderProps {
  currentTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenSos: () => void;
  isLoggedIn: boolean;
  patientName?: string;
  isHighContrast?: boolean;
  onToggleHighContrast?: () => void;
  onOpenShortcuts?: () => void;
}

export const Header: React.FC<HeaderProps> = ({ 
  currentTab, 
  onSelectTab, 
  onOpenSos,
  isLoggedIn,
  patientName,
  isHighContrast,
  onToggleHighContrast,
  onOpenShortcuts
}) => {
  return (
    <header className="bg-[#FFFDF8]/90 backdrop-blur-xl border-b border-[#E6DDC9] sticky top-0 z-50 flex justify-between items-center px-4 md:px-8 h-16 w-full">
      {/* Brand & User Profile */}
      <button
        type="button"
        className="flex items-center gap-3 cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-[#FFFDF8] rounded-lg"
        onClick={() => onSelectTab('dashboard')}
        aria-label="Go to dashboard"
      >
        <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E6DDC9] hover:border-indigo-500 transition-colors">
          <img
            src={USER_AVATAR_URL}
            alt={isLoggedIn && patientName ? patientName : "Echolytix"}
            className="w-full h-full object-cover"
          />
        </div>
        <div className="flex flex-col">
          <div className="flex items-center gap-1.5">
            <span className="material-symbols-outlined text-indigo-600 text-xl">graphic_eq</span>
            <h1 className="font-display font-extrabold text-xl md:text-2xl text-slate-900 tracking-tight">
              ECHOLYTIX
            </h1>
          </div>
          <span className="text-[10px] text-slate-500 font-mono-code hidden sm:inline-block">
            {isLoggedIn && patientName ? `Patient Profile: ${patientName}` : "No Voice Should Go Unheard"}
          </span>
        </div>
      </button>

      {/* Desktop Navigation Links */}
      <nav className="hidden md:flex items-center gap-1 lg:gap-2" aria-label="Primary navigation">
        <button
          type="button"
          onClick={() => onSelectTab('dashboard')}
          aria-current={currentTab === 'dashboard' ? 'page' : undefined}
          aria-keyshortcuts="Alt+1 Alt+D"
          className={`px-3.5 py-1.5 rounded-full text-xs font-mono-code font-semibold transition-all flex items-center gap-1.5 ${
            currentTab === 'dashboard'
              ? 'bg-indigo-500/15 text-indigo-600 border border-indigo-500/30 shadow-[0_0_12px_rgba(99,102,241,0.15)]'
              : 'text-slate-500 hover:text-slate-900 hover:bg-black/5'
          }`}
        >
          <span className="material-symbols-outlined text-sm">home</span>
          Dashboard
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('blink')}
          aria-current={currentTab === 'blink' ? 'page' : undefined}
          aria-disabled={!isLoggedIn}
          aria-keyshortcuts="Alt+2 Alt+B"
          className={`px-3.5 py-1.5 rounded-full text-xs font-mono-code font-semibold transition-all flex items-center gap-1.5 ${
            currentTab === 'blink'
              ? 'bg-indigo-500/15 text-indigo-600 border border-indigo-500/30 shadow-[0_0_12px_rgba(99,102,241,0.15)]'
              : 'text-slate-500 hover:text-slate-900 hover:bg-black/5'
          } ${!isLoggedIn ? 'opacity-60' : ''}`}
        >
          <span className="material-symbols-outlined text-sm">
            {!isLoggedIn ? 'lock' : 'visibility'}
          </span>
          Blink
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('sign')}
          aria-current={currentTab === 'sign' ? 'page' : undefined}
          aria-disabled={!isLoggedIn}
          aria-keyshortcuts="Alt+3 Alt+S"
          className={`px-3.5 py-1.5 rounded-full text-xs font-mono-code font-semibold transition-all flex items-center gap-1.5 ${
            currentTab === 'sign'
              ? 'bg-indigo-500/15 text-indigo-600 border border-indigo-500/30 shadow-[0_0_12px_rgba(99,102,241,0.15)]'
              : 'text-slate-500 hover:text-slate-900 hover:bg-black/5'
          } ${!isLoggedIn ? 'opacity-60' : ''}`}
        >
          <span className="material-symbols-outlined text-sm">
            {!isLoggedIn ? 'lock' : 'front_hand'}
          </span>
          Sign
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('morse')}
          aria-current={currentTab === 'morse' ? 'page' : undefined}
          aria-disabled={!isLoggedIn}
          aria-keyshortcuts="Alt+4 Alt+M"
          className={`px-3.5 py-1.5 rounded-full text-xs font-mono-code font-semibold transition-all flex items-center gap-1.5 ${
            currentTab === 'morse'
              ? 'bg-indigo-500/15 text-indigo-600 border border-indigo-500/30 shadow-[0_0_12px_rgba(99,102,241,0.15)]'
              : 'text-slate-500 hover:text-slate-900 hover:bg-black/5'
          } ${!isLoggedIn ? 'opacity-60' : ''}`}
        >
          <span className="material-symbols-outlined text-sm">
            {!isLoggedIn ? 'lock' : 'keyboard'}
          </span>
          Morse
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('tts')}
          aria-current={currentTab === 'tts' ? 'page' : undefined}
          aria-disabled={!isLoggedIn}
          aria-keyshortcuts="Alt+5 Alt+T"
          className={`px-3.5 py-1.5 rounded-full text-xs font-mono-code font-semibold transition-all flex items-center gap-1.5 ${
            currentTab === 'tts'
              ? 'bg-indigo-500/15 text-indigo-600 border border-indigo-500/30 shadow-[0_0_12px_rgba(99,102,241,0.15)]'
              : 'text-slate-500 hover:text-slate-900 hover:bg-black/5'
          } ${!isLoggedIn ? 'opacity-60' : ''}`}
        >
          <span className="material-symbols-outlined text-sm">
            {!isLoggedIn ? 'lock' : 'record_voice_over'}
          </span>
          TTS
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('remote')}
          aria-current={currentTab === 'remote' ? 'page' : undefined}
          aria-disabled={!isLoggedIn}
          aria-keyshortcuts="Alt+6 Alt+R"
          className={`px-3.5 py-1.5 rounded-full text-xs font-mono-code font-semibold transition-all flex items-center gap-1.5 ${
            currentTab === 'remote'
              ? 'bg-indigo-500/15 text-indigo-600 border border-indigo-500/30 shadow-[0_0_12px_rgba(99,102,241,0.15)]'
              : 'text-slate-500 hover:text-slate-900 hover:bg-black/5'
          } ${!isLoggedIn ? 'opacity-60' : ''}`}
        >
          <span className="material-symbols-outlined text-sm">
            {!isLoggedIn ? 'lock' : 'devices'}
          </span>
          Remote
        </button>
      </nav>

      {/* Action Controls: Accessibility Contrast Toggle, Shortcuts Guide & Emergency SOS */}
      <div className="flex items-center gap-2">
        {onOpenShortcuts && (
          <button
            type="button"
            onClick={onOpenShortcuts}
            aria-label="Open keyboard shortcuts and display size guide"
            aria-keyshortcuts="?"
            title="Keyboard Shortcuts & Text Size (?)"
            className="w-8 h-8 rounded-full border border-[#E6DDC9] hover:border-indigo-500 flex items-center justify-center text-slate-600 hover:text-indigo-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <span className="material-symbols-outlined text-base">help</span>
          </button>
        )}

        {onToggleHighContrast && (
          <button
            type="button"
            onClick={onToggleHighContrast}
            aria-label={isHighContrast ? "Switch to standard contrast mode" : "Switch to high contrast accessibility mode"}
            title={isHighContrast ? "Standard Contrast" : "High Contrast"}
            className="w-8 h-8 rounded-full border border-[#E6DDC9] hover:border-indigo-500 flex items-center justify-center text-slate-600 hover:text-indigo-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <span className="material-symbols-outlined text-base">contrast</span>
          </button>
        )}

        {/* Emergency SOS Trigger */}
        <button
          type="button"
          onClick={isLoggedIn ? onOpenSos : () => onSelectTab('dashboard')}
          aria-label={isLoggedIn ? 'Open emergency SOS' : 'Sign in to use emergency SOS'}
          aria-disabled={!isLoggedIn}
          aria-keyshortcuts="Alt+E"
          className={`bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 border border-rose-500/30 rounded-full px-4 py-1.5 font-mono-code text-xs font-bold tracking-widest flex items-center gap-1.5 transition-all active:scale-95 shadow-[0_0_12px_rgba(244,63,94,0.15)] ${
            !isLoggedIn ? 'opacity-60 cursor-not-allowed' : ''
          }`}
        >
          <span className="material-symbols-outlined text-sm animate-pulse">
            {!isLoggedIn ? 'lock' : 'warning'}
          </span>
          SOS
        </button>
      </div>
    </header>
  );
};
