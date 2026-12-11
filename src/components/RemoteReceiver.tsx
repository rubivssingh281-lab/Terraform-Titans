import React, { useState, useEffect, useRef, useReducer } from 'react';
import { speakText, playBeep } from '../utils/sound';
import { createRemotePairingCode, fetchRemoteServerIp } from '../utils/remote-session';
import { parseRemoteStreamMessage } from '../utils/remote-events';
import { getRemoteText, initialRemoteTextState, remoteTextReducer } from '../utils/remote-text';
import { copyTextToClipboard } from '../utils/clipboard';

interface RemoteReceiverProps {
  onAddPhraseHistory: (text: string, mode: 'Blink' | 'Sign' | 'Morse' | 'TTS') => void;
  onOpenSos: () => void;
}

export const RemoteReceiver: React.FC<RemoteReceiverProps> = ({
  onAddPhraseHistory,
  onOpenSos,
}) => {
  const [pairingCode, setPairingCode] = useState<string>('');
  const [isPaired, setIsPaired] = useState<boolean>(false);
  const [loadingCode, setLoadingCode] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string>('');

  // Receivers and text containers
  const [remoteText, dispatchRemoteText] = useReducer(remoteTextReducer, initialRemoteTextState);
  const { accumulatedText, spelledWord, morseBuffer } = remoteText;
  const [activeSenderMode, setActiveSenderMode] = useState<string>('Unknown');
  const [eventLogs, setEventLogs] = useState<{ id: string; msg: string; time: string }[]>([]);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  const esRef = useRef<EventSource | null>(null);
  const onOpenSosRef = useRef(onOpenSos);

  // Sync SOS callback ref
  useEffect(() => {
    onOpenSosRef.current = onOpenSos;
  }, [onOpenSos]);

  const [serverIp, setServerIp] = useState<string>('');

  useEffect(() => {
    if (copyStatus === 'idle') return;
    const timer = setTimeout(() => setCopyStatus('idle'), 2500);
    return () => clearTimeout(timer);
  }, [copyStatus]);

  // Generate pairing code and fetch network info on mount
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoadingCode(true);
    setErrorMessage('');

    createRemotePairingCode(fetch, controller.signal)
      .then((code) => {
        if (active) {
          setPairingCode(code);
          setLoadingCode(false);
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.error('Could not generate remote pairing session:', error);
        if (active) {
          setErrorMessage('Could not generate pairing session. Please check your connection.');
          setLoadingCode(false);
        }
      });

    fetchRemoteServerIp(fetch, controller.signal)
      .then((ip) => {
        if (active && ip) {
          setServerIp(ip);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Could not load local network address for pairing:', error);
        }
      });

    return () => {
      active = false;
      controller.abort();
      if (esRef.current) {
        esRef.current.close();
      }
    };
  }, []);

  const addLog = (msg: string) => {
    setEventLogs((prev) => [
      {
        id: Date.now().toString() + Math.random().toString(),
        msg,
        time: new Date().toLocaleTimeString(),
      },
      ...prev.slice(0, 19),
    ]);
  };

  // Connect SSE Stream when pairing code is set
  useEffect(() => {
    if (!pairingCode) return;

    if (esRef.current) {
      esRef.current.close();
    }

    const sseUrl = `/api/remote/session/stream?code=${pairingCode}`;
    const es = new EventSource(sseUrl);
    esRef.current = es;

    es.onopen = () => {
      addLog('Secure stream connection opened. Waiting for mobile device...');
    };

    es.onerror = () => {
      console.warn('SSE stream encountered an error, retrying...');
      addLog('Stream network reconnecting...');
    };

    es.onmessage = (event) => {
      try {
        const message = parseRemoteStreamMessage(event.data);
        if (message.type === 'ping') return;

        if (message.type === 'status') {
          setIsPaired(message.connected);
          if (message.connected) {
            addLog('Mobile device is active.');
          }
          return;
        }

        if (message.type === 'connected') {
          setIsPaired(true);
          addLog('Mobile device connected successfully!');
          playBeep(880, 0.12);
          setTimeout(() => playBeep(1200, 0.12), 100);
          return;
        }

        switch (message.type) {
          case 'morse':
            dispatchRemoteText({ type: 'morse', value: message.value });
            break;

          case 'char':
            dispatchRemoteText({ type: 'char', value: message.value });
            addLog(`Received character input: "${message.value}"`);
            break;

          case 'word':
            if (message.value) {
              dispatchRemoteText({ type: 'word', value: message.value });
              addLog(`Received spelling word: "${message.value}"`);
            }
            break;

          case 'phrase':
            if (message.value) {
              dispatchRemoteText({ type: 'phrase', value: message.value });
              addLog(`Received complete phrase: "${message.value}"`);
            }
            break;

          case 'clear':
            dispatchRemoteText({ type: 'clear' });
            addLog('Received remote CLEAR action.');
            break;

          case 'backspace':
            dispatchRemoteText({ type: 'backspace' });
            addLog('Received remote BACKSPACE action.');
            break;

          case 'beep':
            playBeep(message.value.freq, message.value.duration ?? 0.1);
            break;

          case 'speak':
            if (message.value.trim()) {
              speakText(message.value);
              addLog(`Speaking: "${message.value}"`);
            }
            break;

          case 'sos':
            addLog('🚨 EMERGENCY SOS RECEIVED FROM REMOTE!');
            onOpenSosRef.current();
            break;
        }
      } catch (error) {
        console.error('Invalid remote SSE message:', error);
      }
    };

    return () => {
      es.close();
    };
  }, [pairingCode]);

  const handleSpeakAccumulated = () => {
    const textToSpeak = getRemoteText(remoteText);
    if (!textToSpeak) return;
    speakText(textToSpeak);
    addLog(`Speaking (manual): "${textToSpeak}"`);
  };

  const handleSaveToHistory = () => {
    const fullText = getRemoteText(remoteText);
    if (!fullText) return;
    onAddPhraseHistory(`"${fullText}"`, 'Blink');
    addLog('Saved current sentence to local phrase history.');
    playBeep(900, 0.1);
  };

  const handleClearLocal = () => {
    dispatchRemoteText({ type: 'clear' });
    addLog('Cleared local text container.');
    playBeep(400, 0.15);
  };

  const handleCopyToClipboard = async () => {
    const fullText = getRemoteText(remoteText);
    if (!fullText) return;
    try {
      await copyTextToClipboard(fullText, navigator.clipboard);
      setCopyStatus('copied');
      addLog('Copied text to clipboard.');
      playBeep(900, 0.08);
    } catch (error) {
      console.warn('Could not copy remote receiver text:', error);
      setCopyStatus('failed');
      addLog('Clipboard copy failed. Check browser permissions and try again.');
    }
  };

  const isLocalIp = (host: string): boolean => {
    const parts = host.split(':')[0].split('.');
    if (parts.length === 4) {
      const first = parseInt(parts[0], 10);
      const second = parseInt(parts[1], 10);
      if (first === 127 || first === 10) return true;
      if (first === 192 && second === 168) return true;
      if (first === 172 && second >= 16 && second <= 31) return true;
    }
    return false;
  };

  const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

  const resolvedHost = isLocalhost && serverIp
    ? `${serverIp}:${window.location.port || '3000'}`
    : window.location.host;
  
  // Force HTTPS for production domains (anything that is not localhost or a private IP)
  const isProductionDomain = !isLocalhost && !isLocalIp(resolvedHost);
  const resolvedProtocol = isProductionDomain || resolvedHost.includes('ngrok') ? 'https:' : window.location.protocol;
  const pairingUrl = `${resolvedProtocol}//${resolvedHost}/?remote-sender=true&code=${pairingCode}`;
  const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(
    pairingUrl
  )}`;

  return (
    <main className="p-4 md:p-6 max-w-[1280px] mx-auto w-full flex flex-col gap-6 pb-28 md:pb-12 animate-fade-in">
      {/* Title */}
      <div>
        <h1 className="font-display font-extrabold text-2xl md:text-3xl text-slate-900 mb-0.5 flex items-center gap-2">
          <span className="material-symbols-outlined text-indigo-600 text-3xl">cell_tower</span>
          Remote Camera Receiver
        </h1>
        <p className="font-body text-slate-500 text-xs md:text-sm max-w-2xl">
          Pair with a mobile phone's webcam to perform blink or sign tracking from a distance, streaming output text in real-time.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column - Setup & Pairing */}
        <section className="lg:col-span-5 flex flex-col gap-5">
          <div className="bg-[#FCFAF4] border border-[#E6DDC9] rounded-2xl p-5 flex flex-col gap-4">
            <h2 className="font-mono-code text-xs font-bold text-indigo-600 tracking-wider uppercase">
              1. PAIR YOUR MOBILE CAMERA
            </h2>

            {loadingCode ? (
              <div className="flex flex-col items-center justify-center py-10 gap-3">
                <span className="material-symbols-outlined text-3xl text-indigo-600 animate-spin">
                  progress_activity
                </span>
                <span className="font-mono-code text-xs text-slate-500">GENERATING PAIRING SESSION...</span>
              </div>
            ) : errorMessage ? (
              <div className="text-center py-6 text-rose-600 font-mono-code text-xs flex flex-col gap-2">
                <span className="material-symbols-outlined text-3xl text-rose-600">error</span>
                <span>{errorMessage}</span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-4">
                {/* Pairing Code Display */}
                <div className="flex flex-col items-center">
                  <span className="text-[10px] text-slate-500 font-mono-code mb-1">PAIRING CODE</span>
                  <div className="bg-[#FFFDF8] border border-[#E6DDC9] font-display font-extrabold text-3xl md:text-4xl text-indigo-600 tracking-[0.2em] pl-[0.2em] py-2 px-6 rounded-xl shadow-inner">
                    {pairingCode}
                  </div>
                </div>

                {/* QR Code Container */}
                <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-md">
                  <img src={qrCodeUrl} alt="Pairing QR Code" className="w-[180px] h-[180px]" />
                </div>

                {/* Status Indicator */}
                <div className="flex items-center gap-2 mt-1">
                  <span
                    className={`w-3 h-3 rounded-full animate-pulse ${
                      isPaired ? 'bg-emerald-500 shadow-[0_0_8px_#10b981]' : 'bg-amber-500 shadow-[0_0_8px_#f59e0b]'
                    }`}
                  />
                  <span className="font-mono-code text-xs text-slate-700">
                    STATUS: {isPaired ? 'MOBILE CAMERA CONNECTED' : 'WAITING FOR SENDER DEVICE...'}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Connection Guide card */}
          <div className="bg-[#FCFAF4] border border-[#E6DDC9] rounded-2xl p-5 flex flex-col gap-3">
            <h2 className="font-mono-code text-xs font-bold text-indigo-600 tracking-wider uppercase flex items-center gap-1.5">
              <span className="material-symbols-outlined text-sm">info</span>
              Connection & Permissions Guide
            </h2>
            <div className="font-body text-xs text-slate-500 flex flex-col gap-2.5 leading-relaxed">
              <p>
                <strong>Option A: Local Wi-Fi (Same Network)</strong>
                <br />
                Make sure your phone is connected to the same Wi-Fi network as this laptop. Open the camera app on your phone and scan the QR code to pair.
              </p>
              <p>
                <strong>Option B: Access from Anywhere (Remote/HTTPS)</strong>
                <br />
                To connect from external cellular networks or ensure camera permissions work without restriction, host Echolytix behind a secure tunnel like <code className="text-indigo-600">ngrok</code>:
              </p>
              <pre className="bg-[#FFFDF8] border border-[#E6DDC9] p-2 rounded-lg font-mono-code text-[11px] text-slate-700 select-all overflow-x-auto">
                ngrok http 3000
              </pre>
              <p className="text-[10px] text-slate-400 italic">
                * Note: Mobile browsers restrict camera access (getUserMedia) on non-localhost HTTP connections. Make sure to open the secure <strong className="text-emerald-600">https://</strong> ngrok URL on your laptop so the generated QR code uses HTTPS on your phone.
              </p>
            </div>
          </div>
        </section>

        {/* Right Column - Live Text Receiver & Logs */}
        <section className="lg:col-span-7 flex flex-col gap-5">
          {/* Receiver Output Panel */}
          <div className="bg-[#FCFAF4] border border-[#E6DDC9] rounded-3xl p-6 flex flex-col gap-5 shadow-lg relative overflow-hidden min-h-[300px]">
            {/* Top Row indicators */}
            <div className="flex justify-between items-center border-b border-[#E6DDC9] pb-3">
              <span className="font-mono-code text-xs text-indigo-600 uppercase tracking-widest">
                STREAM OUTPUT PANEL
              </span>
              {morseBuffer && (
                <div className="flex items-center gap-1.5 bg-indigo-500/10 border border-indigo-500/30 px-3 py-1 rounded-full animate-pulse">
                  <span className="material-symbols-outlined text-xs text-indigo-600">keyboard</span>
                  <span className="font-mono-code text-xs text-indigo-500 font-bold tracking-widest">
                    {morseBuffer}
                  </span>
                </div>
              )}
            </div>

            {/* Main text box */}
            <div className="flex-1 flex flex-col justify-center min-h-[140px]">
              {accumulatedText || spelledWord ? (
                <div className="font-display font-medium text-2xl md:text-3xl text-slate-900 leading-normal tracking-wide break-words">
                  {accumulatedText}
                  {spelledWord && (
                    <span className="text-indigo-600 border-b-2 border-indigo-400 animate-pulse ml-1.5">
                      {spelledWord}
                    </span>
                  )}
                </div>
              ) : (
                <div className="font-body text-slate-400 italic text-sm md:text-base text-center py-8">
                  Waiting for characters to be blinked or gestured from mobile device...
                </div>
              )}
            </div>

            {/* Quick Actions Footer */}
            <div className="flex flex-wrap gap-2.5 pt-4 border-t border-[#E6DDC9]">
              <button
                onClick={handleSpeakAccumulated}
                disabled={!accumulatedText && !spelledWord}
                className="bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed text-white font-mono-code text-xs font-bold px-4 py-2.5 rounded-xl flex items-center gap-1.5 transition-all shadow-[0_0_12px_rgba(99,102,241,0.2)] active:scale-95"
              >
                <span className="material-symbols-outlined text-sm">record_voice_over</span>
                Speak Aloud
              </button>
              <button
                onClick={handleCopyToClipboard}
                disabled={!accumulatedText && !spelledWord}
                aria-label={copyStatus === 'copied' ? 'Copied to clipboard' : copyStatus === 'failed' ? 'Copy failed' : 'Copy receiver text'}
                className={`bg-[#E6DDC9] hover:bg-[#DED4BE] disabled:opacity-40 disabled:cursor-not-allowed font-mono-code text-xs px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 transition-all active:scale-95 ${
                  copyStatus === 'failed' ? 'text-rose-700' : copyStatus === 'copied' ? 'text-emerald-700' : 'text-slate-800'
                }`}
              >
                <span className="material-symbols-outlined text-sm">
                  {copyStatus === 'copied' ? 'check' : copyStatus === 'failed' ? 'error' : 'content_copy'}
                </span>
                {copyStatus === 'copied' ? 'Copied' : copyStatus === 'failed' ? 'Copy failed' : 'Copy'}
              </button>
              <span className="sr-only" aria-live="polite">
                {copyStatus === 'copied' ? 'Text copied to clipboard.' : copyStatus === 'failed' ? 'Could not copy text to clipboard.' : ''}
              </span>
              <button
                onClick={handleSaveToHistory}
                disabled={!accumulatedText && !spelledWord}
                className="bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-600 border border-emerald-500/25 disabled:opacity-40 disabled:cursor-not-allowed font-mono-code text-xs px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 transition-all active:scale-95"
              >
                <span className="material-symbols-outlined text-sm">bookmark</span>
                Save
              </button>
              <button
                onClick={handleClearLocal}
                disabled={!accumulatedText && !spelledWord && !morseBuffer}
                className="bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 disabled:opacity-40 disabled:cursor-not-allowed font-mono-code text-xs px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 transition-all ml-auto active:scale-95"
              >
                <span className="material-symbols-outlined text-sm">clear_all</span>
                Clear
              </button>
            </div>
          </div>

          {/* Real-time System Terminal logs */}
          <div className="bg-[#FCFAF4] border border-[#E6DDC9] rounded-2xl p-5 flex flex-col gap-3">
            <h3 className="font-mono-code text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
              <span className="material-symbols-outlined text-sm animate-pulse text-indigo-600">terminal</span>
              Pairing & Input Signal Terminal
            </h3>

            <div className="h-[140px] overflow-y-auto bg-[#FFFDF8] border border-[#E6DDC9] rounded-xl p-3 flex flex-col gap-2 font-mono-code text-[11px] leading-relaxed text-slate-700 shadow-inner">
              {eventLogs.length === 0 ? (
                <div className="text-slate-400 italic text-center py-10">No signals received yet.</div>
              ) : (
                eventLogs.map((log) => (
                  <div key={log.id} className="flex gap-2.5 border-b border-[#E6DDC9]/40 pb-1.5 last:border-0 last:pb-0">
                    <span className="text-slate-400">[{log.time}]</span>
                    <span className="text-indigo-500">sys_sync:</span>
                    <span className="flex-1 text-slate-900">{log.msg}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
};
