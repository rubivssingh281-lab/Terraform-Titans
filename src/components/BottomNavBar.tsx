import React from 'react';
import { NavTab } from '../types';

interface BottomNavBarProps {
  currentTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  isLoggedIn: boolean;
}

const NAV_ITEMS: { tab: Exclude<NavTab, 'dashboard'>; icon: string; label: string }[] = [
  { tab: 'blink', icon: 'visibility', label: 'Blink' },
  { tab: 'sign', icon: 'front_hand', label: 'Sign' },
  { tab: 'morse', icon: 'keyboard', label: 'Morse' },
  { tab: 'tts', icon: 'record_voice_over', label: 'TTS' },
  { tab: 'remote', icon: 'devices', label: 'Remote' },
];

export const BottomNavBar: React.FC<BottomNavBarProps> = ({ currentTab, onSelectTab, isLoggedIn }) => {
  return (
    <nav aria-label="Mobile navigation" className="md:hidden bg-[#FFFDF8]/95 backdrop-blur-2xl fixed bottom-0 left-0 w-full rounded-t-xl z-50 border-t border-[#E6DDC9] shadow-[0_-4px_20px_rgba(0,0,0,0.5)] flex justify-around items-center h-20 px-2 pb-safe">
      {NAV_ITEMS.map(({ tab, icon, label }) => {
        const isActive = currentTab === tab;
        return (
          <button
            key={tab}
            type="button"
            onClick={() => isLoggedIn ? onSelectTab(tab) : onSelectTab('dashboard')}
            aria-current={isActive ? 'page' : undefined}
            aria-disabled={!isLoggedIn}
            className={`flex flex-col items-center justify-center px-3 py-1.5 rounded-full transition-all ${
              isActive
                ? 'bg-indigo-600 text-white font-bold shadow-[0_0_12px_rgba(99,102,241,0.4)]'
                : 'text-slate-500 hover:text-slate-900'
            } ${!isLoggedIn ? 'opacity-60' : ''}`}
          >
            <span className="material-symbols-outlined text-xl mb-0.5">
              {!isLoggedIn ? 'lock' : icon}
            </span>
            <span className="font-mono-code text-[10px] uppercase tracking-wider">{label}</span>
          </button>
        );
      })}
    </nav>
  );
};
