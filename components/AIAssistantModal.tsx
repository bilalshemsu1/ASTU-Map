'use client';

import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  X,
  MapPin,
  CornerUpRight,
  Loader2,
  RotateCcw,
  Info,
  BookOpen,
  Utensils,
  Laptop,
  Building2,
  Trophy,
  GraduationCap,
  Compass,
  ArrowRight,
} from 'lucide-react';
import { CampusData, Building, Room } from '../lib/types/map';
import { SuggestedPlace, AIChatResponse } from '../lib/utils/aiAssistant';
import { getFacilityOperatingStatus } from '../lib/utils/operatingHours';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestedPlaces?: SuggestedPlace[];
  timestamp: Date;
  retry?: string;
}

interface AIAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
  campusData: CampusData;
  onSelectPlace: (building: Building) => void;
  onStartDirections: (
    building: Building,
    room?: Room,
    originChoice?: 'ask' | 'gps' | 'main_gate' | 'oda_gate'
  ) => void;
}

const QUICK_PROMPTS = [
  { icon: Laptop, label: 'SOEEC & Computing', query: 'Where is the School of Electrical Engineering & Computing?' },
  { icon: BookOpen, label: 'Central Library', query: 'Where is the Central Library and what are its study halls?' },
  { icon: Utensils, label: 'Students Cafeteria', query: 'Where can I find food or the student cafeteria?' },
  { icon: Building2, label: 'Registrar & Admin', query: 'Where is the New Administration Building for transcripts?' },
  { icon: Trophy, label: 'Sports Stadium', query: 'Where are the ASTU stadium and tennis courts?' },
  { icon: GraduationCap, label: 'Freshman Dorms', query: 'Where are the freshman dormitories and programs?' },
];

/**
 * Inline text formatter for bold, code, and italic tokens.
 */
function renderInlineFormatted(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*.*?\*\*|`.*?`|\*[^*\n]+?\*)/g);
  return tokens.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={index} className="font-bold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={index} className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px] text-blue-700">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={index} className="italic text-slate-700">
          {part.slice(1, -1)}
        </em>
      );
    }
    return part;
  });
}

/**
 * Renders assistant messages with proper markdown paragraphs, lists, and callout blocks.
 */
function FormattedMessage({ content }: { content: string }) {
  const normalized = content.replace(/\r\n/g, '\n');
  const blocks = normalized.split(/\n\s*\n/);

  return (
    <div className="space-y-2 text-sm leading-relaxed text-slate-700">
      {blocks.map((block, bIdx) => {
        const trimmed = block.trim();
        if (!trimmed) return null;

        // Blockquote / Tip / Note
        if (trimmed.startsWith('>')) {
          const quoteText = trimmed
            .split('\n')
            .map((line) => line.replace(/^>\s?/, ''))
            .join(' ');
          return (
            <div
              key={bIdx}
              className="p-2.5 rounded-xl bg-blue-50/70 border border-blue-100 text-blue-900 text-xs flex items-start gap-2 my-1"
            >
              <Info className="w-3.5 h-3.5 text-blue-600 flex-shrink-0 mt-0.5" />
              <div className="leading-snug">{renderInlineFormatted(quoteText)}</div>
            </div>
          );
        }

        // Check if block is a bulleted or numbered list
        const lines = trimmed.split('\n');
        const isList = lines.every((line) => /^(\s*[-*•]|\s*\d+\.)/.test(line.trim()));

        if (isList) {
          return (
            <ul key={bIdx} className="space-y-1.5 my-1 pl-1">
              {lines.map((line, lIdx) => {
                const itemText = line.replace(/^(\s*[-*•]|\s*\d+\.)\s*/, '');
                return (
                  <li key={lIdx} className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-600 flex-shrink-0 mt-2" />
                    <span className="flex-1 leading-relaxed">{renderInlineFormatted(itemText)}</span>
                  </li>
                );
              })}
            </ul>
          );
        }

        // Regular paragraph (handles inline breaks)
        return (
          <p key={bIdx} className="leading-relaxed">
            {lines.map((line, lIdx) => (
              <React.Fragment key={lIdx}>
                {lIdx > 0 && <br />}
                {renderInlineFormatted(line)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

export default function AIAssistantModal({
  isOpen,
  onClose,
  campusData,
  onSelectPlace,
  onStartDirections,
}: AIAssistantModalProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const messageSequence = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-scroll to bottom on new message
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'instant' });
    }
  }, [messages, isOpen, isLoading]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    dialog.showModal();
    if (window.matchMedia('(pointer: fine)').matches) inputRef.current?.focus();
    return () => dialog.close();
  }, [isOpen]);

  const handleSendMessage = async (textToSend?: string, retry = false) => {
    const text = (textToSend || inputValue).trim();
    if (!text || isLoading) return;

    const userMessage: ChatMessage = {
      id: `user_${++messageSequence.current}`,
      role: 'user',
      content: text,
      timestamp: new Date(),
    };

    const history = retry ? messages.slice(0, -2) : messages;
    const newMessages = [...history, userMessage];
    setMessages(newMessages);
    if (!retry) setInputValue('');
    setIsLoading(true);

    try {
      const historyPayload = history.slice(-6).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: historyPayload,
        }),
      });

      if (!res.ok) {
        throw new Error(`Server returned ${res.status}`);
      }

      const data = (await res.json()) as AIChatResponse;

      const assistantMessage: ChatMessage = {
        id: `assistant_${++messageSequence.current}`,
        role: 'assistant',
        content: data.reply || 'Here is what I found on the campus map.',
        suggestedPlaces: data.suggestedPlaces,
        timestamp: new Date(),
      };

      setMessages([...newMessages, assistantMessage]);
    } catch (err) {
      console.error('Chat error:', err);
      const errorMessage: ChatMessage = {
        id: `assistant_${++messageSequence.current}`,
        role: 'assistant',
        content: 'Could not reach the campus guide. Try again or use map search.',
        retry: text,
        timestamp: new Date(),
      };
      setMessages([...newMessages, errorMessage]);
    } finally {
      setIsLoading(false);
    }
  };

  const resolveBuilding = (place: SuggestedPlace) => campusData.buildings.find(b =>
    b.id.toLowerCase() === place.buildingId?.toLowerCase() ||
    b.code.toLowerCase() === place.buildingCode?.toLowerCase() ||
    b.name.toLowerCase() === place.buildingName?.toLowerCase()
  );

  const handleClearChat = () => {
    setMessages([]);
  };

  if (!isOpen) return null;

  return (
    <dialog ref={dialogRef} className="campus-guide" aria-labelledby="guide-title"
      onCancel={onClose} onClick={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
      }}>
      <header>
        <Compass size={21} />
        <h2 id="guide-title">Campus guide</h2>
        {messages.length > 0 && <button disabled={isLoading} onClick={handleClearChat} title="Reset conversation"><RotateCcw size={18}/></button>}
        <button onClick={onClose} aria-label="Close campus guide"><X size={20}/></button>
      </header>
      <div className="guide-thread custom-scrollbar">
        {!messages.length && (
          <section>
            <h3>Where are you heading?</h3>
            <p>Ask about a room, opening hours or the walk from your gate.</p>
            <div className="guide-prompts">
              {QUICK_PROMPTS.map(({ icon: Icon, label, query }) => (
                <button key={label} onClick={() => handleSendMessage(query)}>
                  <Icon size={17}/>{label}<ArrowRight size={16}/>
                </button>
              ))}
            </div>
          </section>
        )}
        <div role="log" aria-label="Conversation">
          {messages.map((msg, i) => (
            <article key={msg.id} className={msg.role === 'user' ? 'guide-question' : 'guide-answer'}>
              {msg.role === 'user' ? msg.content : <FormattedMessage content={msg.content}/>}
              {msg.retry && i === messages.length - 1 && <button className="room-route" onClick={() => handleSendMessage(msg.retry, true)}>Try again</button>}
              {msg.suggestedPlaces?.map(place => {
                const building = resolveBuilding(place);
                if (!building) return null;
                const room = place.roomName ? building.rooms?.find(r => r.name.toLowerCase().includes(place.roomName!.toLowerCase())) : undefined;
                const hours = getFacilityOperatingStatus(building);
                return (
                  <section className="guide-match" key={building.id + (place.roomName ?? '')}>
                    <span className="building-code">{building.code}</span>
                    <strong>{building.name}</strong>
                    {room && <p>{room.name}</p>}
                    {hours && <p>{hours.badgeLabel} / {hours.statusDetail}</p>}
                    {place.reason && <p>{place.reason}</p>}
                    <div className="flex gap-2">
                      <button onClick={() => { onClose(); onSelectPlace(building); }}><MapPin size={16}/> Show on map</button>
                      <button onClick={() => { onClose(); onStartDirections(building, room, 'ask'); }}><CornerUpRight size={16}/> Directions</button>
                    </div>
                  </section>
                );
              })}
            </article>
          ))}
        </div>
        {isLoading && <p role="status" className="flex gap-2 items-center"><Loader2 className="animate-spin" size={16}/> Checking campus information...</p>}
        <div ref={messagesEndRef} />
      </div>
      <form onSubmit={e => { e.preventDefault(); handleSendMessage(); }}>
        <input ref={inputRef} value={inputValue} onChange={e => setInputValue(e.target.value)}
          aria-label="Ask the campus guide" placeholder="Ask about a place or room" />
        <button className="way-action" disabled={!inputValue.trim() || isLoading} title="Send question"><Send size={18}/></button>
      </form>
    </dialog>
  );
}
