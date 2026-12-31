'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import QRCode from 'qrcode';
import { Check, Copy, Download, ExternalLink, MessageCircle, Send, Share2, X } from 'lucide-react';
import type { Building, Room } from '../lib/types/map';

export type ShareTarget = {
  building: Building;
  room?: Room;
  route?: { originId?: string; originName?: string; avoidStairs: boolean };
};

export default function CampusShareModal({ target, onClose }: {
  target: ShareTarget;
  onClose: () => void;
}) {
  const { building, room, route } = target;
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [qr, setQr] = useState<string>();
  const [status, setStatus] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [url] = useState(() => {
    const link = new URL(window.location.pathname, window.location.origin);
    link.searchParams.set('place', building.id);
    if (room) link.searchParams.set('room', room.id);
    if (route) {
      link.searchParams.set('start', route.originId ?? 'choose');
      if (route.avoidStairs) link.searchParams.set('avoidStairs', '1');
    }
    return link.href;
  });
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const title = route ? 'Share route' : room ? 'Share room' : 'Share location';
  const name = room ? room.name + ' at ' + building.name : building.name;
  const description = route ? 'Walk to ' + name + (route.originName ? ' from ' + route.originName : '') : name;
  const text = description + ' | ASTU campus map';

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(url, { width: 640, margin: 4, errorCorrectionLevel: 'M' })
      .then(data => { if (!cancelled) setQr(data); })
      .catch(() => { if (!cancelled) setQr(''); });
    return () => { cancelled = true; };
  }, [url, attempt]);

  useEffect(() => {
    if (status !== 'Copied') return;
    const timeout = setTimeout(() => setStatus(''), 2400);
    return () => clearTimeout(timeout);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus('Copied');
    } catch {
      field.current?.focus();
      field.current?.select();
      setStatus('Copy the selected link manually.');
    }
  }

  async function share() {
    try {
      await navigator.share({ title: text, text: description, url });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setStatus('Sharing failed. Copy the link instead.');
    }
  }

  return (
    <dialog ref={dialog} className="share-sheet" aria-labelledby="share-heading" onCancel={onClose}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
      }}>
      <header>
        <h2 id="share-heading">{title}</h2>
        <button onClick={onClose} aria-label="Close sharing"><X size={20}/></button>
      </header>
      <div className="share-body custom-scrollbar">
        <span className="building-code">{building.code}</span>
        <h3>{building.name}</h3>
        {room && <p>{room.name}{room.floor != null && (room.floor === 0 ? ' / Ground floor' : ' / Floor ' + room.floor)}</p>}
        {route && <p>{route.originName ? 'From ' + route.originName : 'Your position stays private. Recipients choose their starting point.'}</p>}
        {route?.avoidStairs && <p>Avoid known stairs</p>}
        <div className="share-link">
          <input aria-label="Share link" ref={field} value={url} readOnly onFocus={e => e.target.select()}/>
          <button className="way-action" onClick={copy}>
            {status === 'Copied' ? <Check size={16}/> : <Copy size={16}/>}
            {status === 'Copied' ? status : 'Copy link'}
          </button>
        </div>
        <div role="status">{status}</div>
        {local && <p className="local-link">This local link opens only on this device.</p>}
        <div className="share-actions">
          <a href={'https://t.me/share/url?' + new URLSearchParams({ url, text })} target="_blank" rel="noreferrer"><Send/>Telegram</a>
          <a href={'https://api.whatsapp.com/send?' + new URLSearchParams({ text: text + ' ' + url })} target="_blank" rel="noreferrer"><MessageCircle/>WhatsApp</a>
          {typeof navigator.share === 'function'
            ? <button onClick={share}><Share2/>More apps</button>
            : <a href={url} target="_blank" rel="noreferrer"><ExternalLink/>Open link</a>}
        </div>
        <div className="share-qr">
          {qr ? <>
            <Image unoptimized width={192} height={192} src={qr} alt={title + ' QR code'}/>
            <a href={qr} download={['ASTU',building.code,room?.id,route && 'route','QR'].filter(Boolean).join('_') + '.png'}>
              <Download size={17}/>Save QR
            </a>
          </> : qr === '' ? <button onClick={() => {setQr(undefined); setAttempt(n => n + 1);}}>Retry QR code</button>
            : <p role="status">Creating QR code...</p>}
        </div>
      </div>
    </dialog>
  );
}
