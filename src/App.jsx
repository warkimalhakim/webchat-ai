import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  ChevronDown,
  CircleAlert,
  Download,
  Eye,
  ImagePlus,
  LoaderCircle,
  Menu,
  MessageSquarePlus,
  Pencil,
  Plus,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

const EFFORTS = ['low', 'medium', 'high', 'max'];
const DEFAULT_CONFIG = { endpointId: '', model: '', effort: 'medium' };
const CONFIG_KEY = 'webchat.config';
const LEGACY_CHATS_KEY = 'webchat.chats';
const LEGACY_IMPORT_KEY = 'webchat.legacy-imported';
const STARTER_PROMPTS = [
  'Bantu saya menyusun ide baru',
  'Jelaskan topik yang sedang saya pelajari',
  'Tulis dan rapikan sebuah pesan',
];

function readConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}');
    return {
      endpointId: typeof saved.endpointId === 'string' ? saved.endpointId : '',
      model: typeof saved.model === 'string' ? saved.model : '',
      effort: EFFORTS.includes(saved.effort) ? saved.effort : DEFAULT_CONFIG.effort,
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(result?.error || `Permintaan gagal (HTTP ${response.status}).`);
  }
  return result;
}

function parseSseEvent(eventText) {
  const data = eventText
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .join('\n');
  if (!data || data === '[DONE]') return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

function parseGeneratedImage(content) {
  try {
    const parsed = JSON.parse(content);
    if (
      parsed?.type === 'generated-image' &&
      typeof parsed.src === 'string' &&
      typeof parsed.prompt === 'string'
    ) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function Message({ message, streaming }) {
  const isUser = message.role === 'user';
  const generatedImage = !isUser && parseGeneratedImage(message.content);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadError, setDownloadError] = useState('');

  useEffect(() => {
    if (!previewOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setPreviewOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewOpen]);

  async function downloadImage() {
    setDownloadBusy(true);
    setDownloadError('');
    let objectUrl;
    try {
      const response = await fetch(generatedImage.src);
      if (!response.ok) throw new Error(`Gagal mengambil gambar (HTTP ${response.status}).`);
      const blob = await response.blob();
      if (!blob.type.startsWith('image/')) {
        throw new Error('Respons bukan file gambar yang dapat diunduh.');
      }

      const extension = blob.type.split('/')[1]?.split(/[+;]/)[0] || 'png';
      objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `gambar-ai.${extension}`;
      document.body.append(link);
      link.click();
      link.remove();
    } catch (error) {
      setDownloadError(error.message || 'Gambar gagal diunduh.');
    } finally {
      if (objectUrl) window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setDownloadBusy(false);
    }
  }

  return (
    <>
      <article className={`flex gap-3 ${isUser ? 'flex-row-reverse' : ''}`}>
        <div
          className={`grid size-8 shrink-0 place-items-center rounded-xl ${
            isUser
              ? 'bg-white/10 text-slate-200'
              : 'bg-violet-500/15 text-violet-300 ring-1 ring-inset ring-violet-400/20'
          }`}
          aria-hidden="true"
        >
          {isUser ? <span className="text-[11px] font-semibold">Kamu</span> : <Bot size={17} />}
        </div>
        <div
          className={`max-w-[min(88%,48rem)] rounded-2xl px-4 py-3 text-[15px] leading-7 shadow-sm ${
            isUser
              ? 'rounded-br-md bg-violet-600 text-white'
              : 'rounded-tl-md border border-white/[0.07] bg-[#12151f] text-slate-200'
          }`}
        >
          {generatedImage ? (
            <div className="space-y-3">
              <img
                src={generatedImage.src}
                alt={generatedImage.prompt}
                className="h-auto max-h-[min(70vh,40rem)] max-w-full rounded-xl object-contain"
              />
              <p className="text-xs leading-5 text-slate-400">{generatedImage.prompt}</p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewOpen(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 transition hover:border-violet-300/30 hover:bg-violet-400/10 hover:text-white"
                >
                  <Eye size={14} /> Tinjau
                </button>
                <button
                  type="button"
                  onClick={downloadImage}
                  disabled={downloadBusy}
                  className="flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 transition hover:border-violet-300/30 hover:bg-violet-400/10 hover:text-white disabled:cursor-wait disabled:opacity-50"
                >
                  {downloadBusy ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}
                  {downloadBusy ? 'Mengunduh...' : 'Download'}
                </button>
              </div>
              {downloadError && (
                <p role="alert" className="text-xs leading-5 text-rose-300">
                  {downloadError}{' '}
                  <a
                    href={generatedImage.src}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2 hover:text-rose-200"
                  >
                    Buka gambar
                  </a>
                </p>
              )}
            </div>
          ) : message.content ? (
            <div className="whitespace-pre-wrap break-words">{message.content}</div>
          ) : (
            <span className="flex items-center gap-1.5 py-1 text-slate-400" aria-label="Menunggu respons">
              <span className="size-1.5 animate-pulse rounded-full bg-violet-300" />
              <span className="size-1.5 animate-pulse rounded-full bg-violet-300 [animation-delay:150ms]" />
              <span className="size-1.5 animate-pulse rounded-full bg-violet-300 [animation-delay:300ms]" />
            </span>
          )}
          {streaming && (
            <span className="ml-1 inline-block h-4 w-1 animate-pulse rounded-full bg-violet-300 align-middle" />
          )}
        </div>
      </article>
      {previewOpen && generatedImage && (
        <div
          className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-black/90 p-4 backdrop-blur-sm sm:p-8"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPreviewOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Tinjau gambar hasil generasi"
            className="flex max-h-full w-full max-w-6xl flex-col items-center gap-4"
          >
            <div className="flex w-full items-center justify-end gap-2">
              <button
                type="button"
                onClick={downloadImage}
                disabled={downloadBusy}
                className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-sm text-white transition hover:bg-white/15 disabled:opacity-50"
              >
                {downloadBusy ? <LoaderCircle size={16} className="animate-spin" /> : <Download size={16} />}
                Download
              </button>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                aria-label="Tutup tinjauan gambar"
                className="grid size-10 place-items-center rounded-xl border border-white/15 bg-white/10 text-white transition hover:bg-white/15"
              >
                <X size={18} />
              </button>
            </div>
            <img
              src={generatedImage.src}
              alt={generatedImage.prompt}
              className="min-h-0 max-h-[calc(100dvh-10rem)] max-w-full rounded-xl object-contain"
            />
            <p className="max-w-3xl text-center text-sm text-slate-300">{generatedImage.prompt}</p>
            {downloadError && (
              <p role="alert" className="text-center text-xs text-rose-300">
                {downloadError}{' '}
                <a
                  href={generatedImage.src}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2 hover:text-rose-200"
                >
                  Buka gambar
                </a>
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function EndpointManagerDialog({ endpoints, instructions, onClose, onEndpointsChange, onInstructionsChange }) {
  const [view, setView] = useState('list');
  const [editingId, setEditingId] = useState('');
  const [endpointForm, setEndpointForm] = useState({ name: '', baseUrl: '', apiKey: '' });
  const [modelText, setModelText] = useState('');
  const [endpointBusy, setEndpointBusy] = useState(false);
  const [endpointError, setEndpointError] = useState('');
  const [instructionForm, setInstructionForm] = useState({
    chatInstruction: instructions.chatInstruction || '',
    imageInstruction: instructions.imageInstruction || '',
  });
  const [instructionsBusy, setInstructionsBusy] = useState(false);
  const [instructionsError, setInstructionsError] = useState('');
  const [instructionsSaved, setInstructionsSaved] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(false);

  useEffect(() => {
    setInstructionForm({
      chatInstruction: instructions.chatInstruction || '',
      imageInstruction: instructions.imageInstruction || '',
    });
  }, [instructions]);

  async function saveInstructions(event) {
    event.preventDefault();
    setInstructionsBusy(true);
    setInstructionsError('');
    setInstructionsSaved(false);
    try {
      const saved = await requestJson('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          chatInstruction: instructionForm.chatInstruction,
          imageInstruction: instructionForm.imageInstruction,
        }),
      });
      onInstructionsChange({
        chatInstruction: saved.chatInstruction || '',
        imageInstruction: saved.imageInstruction || '',
      });
      setInstructionsSaved(true);
    } catch (error) {
      setInstructionsError(error.message);
    } finally {
      setInstructionsBusy(false);
    }
  }

  function startCreate() {
    setEditingId('');
    setEndpointForm({ name: '', baseUrl: '', apiKey: '' });
    setModelText('');
    setEndpointError('');
    setView('form');
  }

  function startEdit(endpoint) {
    setEditingId(endpoint.id);
    setEndpointForm({
      name: endpoint?.name || '',
      baseUrl: endpoint?.baseUrl || '',
      apiKey: '',
    });
    setModelText(endpoint?.models.join('\n') || '');
    setEndpointError('');
    setView('form');
  }

  async function saveEndpoint(event) {
    event.preventDefault();
    setEndpointBusy(true);
    setEndpointError('');
    try {
      const models = modelText.split(/[\n,]/).map((model) => model.trim()).filter(Boolean);
      const endpoint = await requestJson(
        editingId ? `/api/endpoints/${encodeURIComponent(editingId)}` : '/api/endpoints',
        {
          method: editingId ? 'PUT' : 'POST',
          body: JSON.stringify({ ...endpointForm, models }),
        },
      );
      const nextEndpoints = editingId
        ? endpoints.map((item) => item.id === endpoint.id ? endpoint : item)
        : [...endpoints, endpoint];
      onEndpointsChange(nextEndpoints);
      setView('list');
    } catch (error) {
      setEndpointError(error.message);
    } finally {
      setEndpointBusy(false);
    }
  }

  async function deleteEndpoint(endpoint) {
    if (!window.confirm(`Hapus endpoint “${endpoint.name}”?`)) return;
    setEndpointBusy(true);
    setEndpointError('');
    try {
      await requestJson(`/api/endpoints/${encodeURIComponent(endpoint.id)}`, { method: 'DELETE' });
      const nextEndpoints = endpoints.filter((item) => item.id !== endpoint.id);
      onEndpointsChange(nextEndpoints);
    } catch (error) {
      setEndpointError(error.message);
    } finally {
      setEndpointBusy(false);
    }
  }

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="endpoint-manager-title"
        className="max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-white/10 bg-[#11141e] shadow-2xl shadow-black/50"
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] px-6 py-5">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-violet-300">Koneksi AI & Instruksi</p>
            <h2 id="endpoint-manager-title" className="mt-1 text-lg font-semibold text-white">
              {view === 'form' ? (editingId ? 'Edit endpoint' : 'Tambah endpoint') : 'Pengaturan'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 transition hover:bg-white/5 hover:text-white"
            aria-label="Tutup pengaturan"
          >
            <X size={18} />
          </button>
        </div>
        {view === 'list' ? (
          <div className="space-y-4 px-6 py-6">
            <section className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
              <h3>
                <button
                  type="button"
                  onClick={() => setInstructionsOpen((open) => !open)}
                  aria-expanded={instructionsOpen}
                  aria-controls="instructions-panel"
                  className="flex w-full items-center gap-2 text-left"
                >
                  <ChevronDown
                    size={16}
                    className={`shrink-0 text-slate-400 transition-transform ${instructionsOpen ? 'rotate-180' : ''}`}
                  />
                  <span className="text-sm font-semibold text-slate-200">Instruksi</span>
                  {!instructionsOpen && (instructions.chatInstruction || instructions.imageInstruction) && (
                    <span className="rounded-full bg-violet-400/15 px-2 py-0.5 text-[10px] font-medium text-violet-200">
                      aktif
                    </span>
                  )}
                  <span className="ml-auto text-xs text-slate-500">{instructionsOpen ? 'Sembunyikan' : 'Tampilkan'}</span>
                </button>
              </h3>
              {instructionsOpen && (
                <div id="instructions-panel">
                  <p className="mt-2 text-xs leading-5 text-slate-500">
                    Pengingat instruksi dasar (peran, gaya jawaban, aturan) yang dikirim pada setiap permintaan — mirip CLAUDE.md pada Claude Code.
                  </p>
                  <form onSubmit={saveInstructions} className="mt-3 space-y-3">
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-medium text-slate-400">Instruksi chat</span>
                      <textarea
                        rows={3}
                        maxLength={20000}
                        value={instructionForm.chatInstruction}
                        onChange={(event) => setInstructionForm((current) => ({ ...current, chatInstruction: event.target.value }))}
                        placeholder="Mis. Balas dalam Bahasa Indonesia, gaya ringkas dan santai."
                        className="w-full resize-y rounded-xl border border-white/10 bg-[#0b0d14] px-3.5 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-violet-400/70"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-medium text-slate-400">Instruksi gambar</span>
                      <textarea
                        rows={3}
                        maxLength={20000}
                        value={instructionForm.imageInstruction}
                        onChange={(event) => setInstructionForm((current) => ({ ...current, imageInstruction: event.target.value }))}
                        placeholder="Mis. Gaya fotografi sinematik, pencahayaan dramatis, rasio 16:9."
                        className="w-full resize-y rounded-xl border border-white/10 bg-[#0b0d14] px-3.5 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-violet-400/70"
                      />
                    </label>
                    {instructionsError && <p role="alert" className="text-sm text-rose-300">{instructionsError}</p>}
                    <div className="flex items-center justify-end gap-3">
                      {instructionsSaved && !instructionsBusy && (
                        <span className="text-xs text-emerald-300">Instruksi tersimpan.</span>
                      )}
                      <button
                        type="submit"
                        disabled={instructionsBusy}
                        className="rounded-xl border border-violet-400/20 bg-violet-500/10 px-3.5 py-2 text-sm font-semibold text-violet-200 transition hover:border-violet-300/40 hover:bg-violet-500/15 disabled:opacity-50"
                      >
                        {instructionsBusy ? 'Menyimpan...' : 'Simpan instruksi'}
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </section>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-slate-400">
                {endpoints.length ? `${endpoints.length} endpoint tersimpan` : 'Belum ada endpoint. Tambahkan endpoint untuk mulai chat.'}
              </p>
              <button
                type="button"
                onClick={startCreate}
                className="flex items-center gap-2 rounded-xl bg-violet-500 px-3.5 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-400"
              >
                <Plus size={16} /> Tambah endpoint
              </button>
            </div>
            {endpointError && <p role="alert" className="text-sm text-rose-300">{endpointError}</p>}
            {endpoints.length ? (
              <div className="overflow-x-auto rounded-2xl border border-white/[0.07]">
                <table className="w-full min-w-[38rem] text-left text-sm">
                  <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-medium">Endpoint</th>
                      <th scope="col" className="px-4 py-3 font-medium">Model</th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {endpoints.map((endpoint) => (
                      <tr key={endpoint.id} className="align-top">
                        <td className="max-w-72 px-4 py-3.5">
                          <p className="truncate font-medium text-slate-200">{endpoint.name}</p>
                          <p className="mt-1 truncate text-xs text-slate-500">{endpoint.baseUrl}</p>
                        </td>
                        <td className="max-w-64 px-4 py-3.5">
                          <p className="truncate text-slate-300">{endpoint.models.join(', ')}</p>
                          <p className="mt-1 text-xs text-slate-500">{endpoint.models.length} model</p>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => startEdit(endpoint)}
                              disabled={endpointBusy}
                              aria-label={`Edit ${endpoint.name}`}
                              className="rounded-lg p-2 text-slate-400 transition hover:bg-white/[0.07] hover:text-white disabled:opacity-40"
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteEndpoint(endpoint)}
                              disabled={endpointBusy}
                              aria-label={`Hapus ${endpoint.name}`}
                              className="rounded-lg p-2 text-slate-400 transition hover:bg-rose-400/10 hover:text-rose-300 disabled:opacity-40"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-white/10 px-5 py-12 text-center">
                <p className="text-sm font-medium text-slate-300">Belum ada endpoint</p>
                <p className="mt-1 text-xs text-slate-500">Simpan endpoint kompatibel OpenAI untuk mengaktifkan chat.</p>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={saveEndpoint} className="space-y-4 px-6 py-6">
            <p className="text-sm text-slate-400">
              Masukkan URL API dan ID model. API key disimpan di server (PostgreSQL) dan tidak dikirim kembali ke browser.
            </p>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-400">Nama endpoint</span>
              <input
                required
                maxLength={100}
                value={endpointForm.name}
                onChange={(event) => setEndpointForm((current) => ({ ...current, name: event.target.value }))}
                placeholder="Mis. OpenAI kompatibel"
                className="w-full rounded-xl border border-white/10 bg-[#0b0d14] px-3.5 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-violet-400/70"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-400">URL dasar</span>
              <input
                required
                type="url"
                value={endpointForm.baseUrl}
                onChange={(event) => setEndpointForm((current) => ({ ...current, baseUrl: event.target.value }))}
                placeholder="https://api.example.com/v1"
                className="w-full rounded-xl border border-white/10 bg-[#0b0d14] px-3.5 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-violet-400/70"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-400">API key</span>
              <input
                required={!editingId}
                type="password"
                autoComplete="new-password"
                value={endpointForm.apiKey}
                onChange={(event) => setEndpointForm((current) => ({ ...current, apiKey: event.target.value }))}
                placeholder={editingId ? 'Kosongkan untuk memakai API key saat ini' : 'Masukkan API key'}
                className="w-full rounded-xl border border-white/10 bg-[#0b0d14] px-3.5 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-violet-400/70"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-400">ID model</span>
              <textarea
                required
                rows={4}
                value={modelText}
                onChange={(event) => setModelText(event.target.value)}
                placeholder={'model-id-1\nmodel-id-2'}
                className="w-full resize-y rounded-xl border border-white/10 bg-[#0b0d14] px-3.5 py-3 font-mono text-xs text-white outline-none placeholder:text-slate-600 focus:border-violet-400/70"
              />
            </label>
            {endpointError && <p role="alert" className="text-sm text-rose-300">{endpointError}</p>}
            <div className="flex justify-end gap-2 border-t border-white/[0.07] pt-4">
              <button
                type="button"
                disabled={endpointBusy}
                onClick={() => setView('list')}
                className="rounded-xl px-4 py-2.5 text-sm text-slate-400 transition hover:bg-white/[0.05] hover:text-white disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={endpointBusy}
                className="rounded-xl bg-violet-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-400 disabled:opacity-50"
              >
                {endpointBusy ? 'Menyimpan...' : editingId ? 'Simpan perubahan' : 'Simpan endpoint'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

export default function App() {
  const [config, setConfig] = useState(readConfig);
  const [endpoints, setEndpoints] = useState([]);
  const [chats, setChats] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messagesByChat, setMessagesByChat] = useState({});
  const [input, setInput] = useState('');
  const [generationMode, setGenerationMode] = useState('chat');
  const [busy, setBusy] = useState(false);
  const [loadingChats, setLoadingChats] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [instructions, setInstructions] = useState({ chatInstruction: '', imageInstruction: '' });
  const [notice, setNotice] = useState('');
  const [configured, setConfigured] = useState(false);
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const activeChat = chats.find((chat) => chat.id === activeId);
  const messages = messagesByChat[activeId] || [];

  useEffect(() => {
    let cancelled = false;
    async function initialize() {
      try {
        const legacyRaw = localStorage.getItem(LEGACY_CHATS_KEY);
        if (legacyRaw && localStorage.getItem(LEGACY_IMPORT_KEY) !== '1') {
          try {
            const legacyChats = JSON.parse(legacyRaw);
            if (Array.isArray(legacyChats) && legacyChats.length) {
              await requestJson('/api/chats/import', {
                method: 'POST',
                body: JSON.stringify({ chats: legacyChats }),
              });
            }
            localStorage.setItem(LEGACY_IMPORT_KEY, '1');
            localStorage.removeItem(LEGACY_CHATS_KEY);
          } catch (error) {
            if (!cancelled) setNotice(`Riwayat lama belum berhasil dipindahkan: ${error.message}`);
          }
        }

        const [chatResult, endpointResult, settingsResult] = await Promise.all([
          requestJson('/api/chats'),
          requestJson('/api/endpoints'),
          requestJson('/api/settings'),
        ]);
        if (cancelled) return;
        const nextEndpoints = endpointResult.endpoints;
        const savedConfig = readConfig();
        const selectedEndpoint = nextEndpoints.find((endpoint) => endpoint.id === savedConfig.endpointId)
          || nextEndpoints[0];
        const nextConfig = {
          ...savedConfig,
          endpointId: selectedEndpoint?.id || '',
          model: selectedEndpoint?.models.includes(savedConfig.model)
            ? savedConfig.model
            : selectedEndpoint?.models[0] || '',
        };
        setEndpoints(nextEndpoints);
        setConfig(nextConfig);
        localStorage.setItem(CONFIG_KEY, JSON.stringify(nextConfig));
        setInstructions({
          chatInstruction: settingsResult.chatInstruction || '',
          imageInstruction: settingsResult.imageInstruction || '',
        });
        setChats(chatResult.chats);
        setActiveId(chatResult.chats[0]?.id || null);
        setConfigured(nextEndpoints.length > 0);
      } catch (error) {
        if (!cancelled) setNotice(error.message);
      } finally {
        if (!cancelled) setLoadingChats(false);
      }
    }
    initialize();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!activeId) {
      setLoadingMessages(false);
      return undefined;
    }
    let cancelled = false;
    setLoadingMessages(true);
    requestJson(`/api/chats/${encodeURIComponent(activeId)}/messages`)
      .then((result) => {
        if (!cancelled) {
          setMessagesByChat((current) => ({ ...current, [activeId]: result.messages }));
        }
      })
      .catch((error) => {
        if (!cancelled) setNotice(error.message);
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });
    return () => { cancelled = true; };
  }, [activeId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: 'end', behavior: 'instant' });
  }, [messages]);

  async function refreshChats() {
    const result = await requestJson('/api/chats');
    setChats(result.chats);
    return result.chats;
  }

  async function createChat() {
    try {
      const chat = await requestJson('/api/chats', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setChats((current) => [chat, ...current]);
      setMessagesByChat((current) => ({ ...current, [chat.id]: [] }));
      setActiveId(chat.id);
      setSidebarOpen(false);
      setNotice('');
      inputRef.current?.focus();
    } catch (error) {
      setNotice(error.message);
    }
  }

  async function deleteChat(chatId) {
    try {
      await requestJson(`/api/chats/${encodeURIComponent(chatId)}`, { method: 'DELETE' });
      const remaining = await refreshChats();
      setMessagesByChat((current) => {
        const next = { ...current };
        delete next[chatId];
        return next;
      });
      if (activeId === chatId) setActiveId(remaining[0]?.id || null);
      setNotice('');
    } catch (error) {
      setNotice(error.message);
    }
  }

  async function clearChat() {
    if (!activeId) return;
    try {
      await requestJson(`/api/chats/${encodeURIComponent(activeId)}/messages`, { method: 'DELETE' });
      setMessagesByChat((current) => ({ ...current, [activeId]: [] }));
      await refreshChats();
      setNotice('');
    } catch (error) {
      setNotice(error.message);
    }
  }

  async function sendMessage(rawText = input, mode = 'chat') {
    const text = rawText.trim();
    if (!text || busy) return;
    if (!config.endpointId || !config.model) {
      setNotice('      Tambahkan endpoint dan pilih model di bawah kolom chat sebelum mengirim pesan.');
      return;
    }
    setInput('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
    setNotice('');
    setBusy(true);

    let chatId = activeId;
    const pendingId = crypto.randomUUID();
    try {
      if (!chatId) {
        const chat = await requestJson('/api/chats', {
          method: 'POST',
          body: JSON.stringify({}),
        });
        chatId = chat.id;
        setActiveId(chatId);
        setChats((current) => [chat, ...current]);
      }

      setMessagesByChat((current) => ({
        ...current,
        [chatId]: [
          ...(current[chatId] || []),
          { id: crypto.randomUUID(), role: 'user', content: text },
          { id: pendingId, role: 'assistant', content: '', streaming: true },
        ],
      }));

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId,
          message: text,
          endpointId: config.endpointId,
          model: config.model,
          effort: config.effort,
          mode,
        }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || `Permintaan gagal (HTTP ${response.status}).`);
      }
      if (mode === 'image') {
        await response.json();
        const saved = await requestJson(`/api/chats/${encodeURIComponent(chatId)}/messages`);
        setMessagesByChat((current) => ({ ...current, [chatId]: saved.messages }));
        await refreshChats();
        return;
      }
      if (!response.body) throw new Error('Browser tidak mendukung streaming respons.');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let assistantContent = '';
      const appendEvent = (eventText) => {
        const event = parseSseEvent(eventText);
        if (event?.error) throw new Error(event.error);
        const delta = event?.choices?.[0]?.delta?.content ?? event?.choices?.[0]?.message?.content;
        if (typeof delta !== 'string' || !delta) return;
        assistantContent += delta;
        setMessagesByChat((current) => ({
          ...current,
          [chatId]: (current[chatId] || []).map((message) =>
            message.id === pendingId ? { ...message, content: assistantContent } : message,
          ),
        }));
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          let boundary;
          while ((boundary = buffer.indexOf('\n\n')) !== -1) {
            appendEvent(buffer.slice(0, boundary));
            buffer = buffer.slice(boundary + 2);
          }
        }
        buffer += decoder.decode().replace(/\r\n/g, '\n');
        if (buffer.trim()) appendEvent(buffer);
      } finally {
        reader.releaseLock();
      }

      const saved = await requestJson(`/api/chats/${encodeURIComponent(chatId)}/messages`);
      setMessagesByChat((current) => ({ ...current, [chatId]: saved.messages }));
      await refreshChats();
    } catch (error) {
      setNotice(error.message);
      if (chatId) {
        setMessagesByChat((current) => ({
          ...current,
          [chatId]: (current[chatId] || []).filter((message) => message.id !== pendingId),
        }));
        try {
          const saved = await requestJson(`/api/chats/${encodeURIComponent(chatId)}/messages`);
          setMessagesByChat((current) => ({ ...current, [chatId]: saved.messages }));
          await refreshChats();
        } catch (refreshError) {
          setNotice(`${error.message} ${refreshError.message}`);
        }
      }
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  function updateConfig(changes) {
    const nextConfig = { ...config, ...changes };
    setConfig(nextConfig);
    localStorage.setItem(CONFIG_KEY, JSON.stringify(nextConfig));
  }

  function selectEndpoint(endpointId) {
    const endpoint = endpoints.find((item) => item.id === endpointId);
    updateConfig({
      endpointId: endpoint?.id || '',
      model: endpoint?.models[0] || '',
    });
  }

  function handleEndpointsChange(nextEndpoints) {
    setEndpoints(nextEndpoints);
    setConfigured(nextEndpoints.length > 0);
    const selectedEndpoint = nextEndpoints.find((endpoint) => endpoint.id === config.endpointId)
      || nextEndpoints[0];
    const nextConfig = {
      ...config,
      endpointId: selectedEndpoint?.id || '',
      model: selectedEndpoint?.models.includes(config.model)
        ? config.model
        : selectedEndpoint?.models[0] || '',
    };
    setConfig(nextConfig);
    localStorage.setItem(CONFIG_KEY, JSON.stringify(nextConfig));
  }

  function handleSubmit(event) {
    event.preventDefault();
    sendMessage(input, generationMode);
  }

  function handleInputChange(event) {
    setInput(event.target.value);
    event.target.style.height = 'auto';
    event.target.style.height = `${Math.min(event.target.scrollHeight, 160)}px`;
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-[#090b12] text-slate-100">
      {sidebarOpen && (
        <button
          type="button"
          aria-label="Tutup menu"
          className="fixed inset-0 z-20 bg-black/60 backdrop-blur-[2px] md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        style={{ '--desktop-sidebar-width': desktopSidebarOpen ? '18rem' : '0px' }}
        className={`chat-sidebar fixed inset-y-0 left-0 z-30 flex w-[min(19rem,88vw)] shrink-0 flex-col border-r border-white/[0.07] bg-[#0d0f17] transition-[width,transform] duration-200 md:static ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        } ${
          desktopSidebarOpen
            ? 'md:translate-x-0'
            : 'md:-translate-x-full md:overflow-hidden md:border-r-0'
        }`}
      >
        <div className="flex h-[4.5rem] items-center gap-3 border-b border-white/[0.07] px-5">
          <div className="grid size-9 place-items-center rounded-xl bg-violet-500/15 text-violet-300 ring-1 ring-inset ring-violet-400/20">
            <Sparkles size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold tracking-wide text-white">Ruang Chat</p>
            <p className="text-[11px] text-slate-500">asisten AI pribadi</p>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-2 text-slate-500 hover:bg-white/5 hover:text-white md:hidden"
            aria-label="Tutup sidebar"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-4 pb-5 pt-4">
          <button
            type="button"
            onClick={createChat}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-violet-400/20 bg-violet-500/10 px-4 py-3 text-sm font-semibold text-violet-200 transition hover:border-violet-300/40 hover:bg-violet-500/15"
          >
            <MessageSquarePlus size={17} />
            Chat baru
          </button>
        </div>

        <div className="flex items-center justify-between px-5 pb-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">Percakapan</h2>
          <span className="rounded-full bg-white/[0.05] px-2 py-0.5 text-[10px] tabular-nums text-slate-500">
            {chats.length}
          </span>
        </div>
        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3" aria-label="Daftar percakapan">
          {loadingChats ? (
            <div className="flex justify-center py-8 text-slate-600"><LoaderCircle size={18} className="animate-spin" /></div>
          ) : chats.length ? chats.map((chat) => (
            <div
              key={chat.id}
              className={`group flex items-center gap-2 rounded-xl px-3 py-2.5 transition ${
                activeId === chat.id ? 'bg-white/[0.07] text-white' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setActiveId(chat.id);
                  setSidebarOpen(false);
                }}
                className="min-w-0 flex-1 text-left"
                aria-current={activeId === chat.id ? 'page' : undefined}
              >
                <span className="block truncate text-[13px]">{chat.title}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Hapus percakapan “${chat.title}”?`)) deleteChat(chat.id);
                }}
                className="rounded-lg p-1.5 text-slate-600 opacity-100 transition hover:bg-rose-400/10 hover:text-rose-300 md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100"
                aria-label={`Hapus ${chat.title}`}
                title="Hapus percakapan"
              >
                <Trash2 size={14} />
              </button>
            </div>
          )) : (
            <p className="px-3 py-4 text-xs leading-5 text-slate-600">Percakapan baru akan muncul di sini.</p>
          )}
        </nav>

        <div className="border-t border-white/[0.07] p-3">
          <div className="mb-3 flex items-center gap-2 rounded-xl bg-white/[0.03] px-3 py-2.5">
            <span className={`size-2 rounded-full ${configured ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            <span className="text-xs text-slate-400">
              {configured ? 'Endpoint siap' : 'Tambahkan endpoint untuk mulai'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-slate-400 transition hover:bg-white/[0.05] hover:text-white"
          >
            <Settings2 size={17} />
            Pengaturan
          </button>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[4.5rem] shrink-0 items-center gap-3 border-b border-white/[0.07] px-4 sm:px-6">
          <button
            type="button"
            onClick={() => {
              if (window.matchMedia('(min-width: 768px)').matches) {
                setDesktopSidebarOpen((open) => !open);
              } else {
                setSidebarOpen((open) => !open);
              }
            }}
            className="rounded-xl p-2 text-slate-400 transition hover:bg-white/[0.05] hover:text-white"
            aria-label="Tampilkan atau sembunyikan menu"
          >
            <Menu size={19} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold text-slate-100">{activeChat?.title || 'Chat baru'}</h1>
            <p className="mt-0.5 truncate text-[11px] text-slate-500">
              {config.model || 'Pilih endpoint dan model'} <span className="mx-1 text-slate-700">·</span> effort {config.effort}
            </p>
          </div>
          {activeId && (
            <button
              type="button"
              onClick={clearChat}
              disabled={busy || !config.endpointId || !config.model}
              className="flex items-center gap-2 rounded-xl border border-white/[0.08] px-3 py-2 text-xs font-medium text-slate-400 transition hover:border-rose-400/30 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 size={14} />
              <span className="hidden sm:inline">Bersihkan</span>
            </button>
          )}
        </header>

        <section className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col px-4 py-7 sm:px-7 sm:py-10">
            {notice && (
              <div role="alert" className="mb-5 flex items-start gap-2 rounded-xl border border-amber-300/15 bg-amber-300/[0.06] px-4 py-3 text-sm text-amber-100/90">
                <CircleAlert size={17} className="mt-0.5 shrink-0 text-amber-300" />
                <span className="min-w-0 flex-1">{notice}</span>
                <button type="button" onClick={() => setNotice('')} aria-label="Tutup pesan" className="text-amber-100/60 hover:text-white">
                  <X size={16} />
                </button>
              </div>
            )}

            {loadingMessages ? (
              <div className="flex flex-1 items-center justify-center text-slate-600">
                <LoaderCircle size={22} className="animate-spin" />
              </div>
            ) : messages.length ? (
              <div className="flex flex-1 flex-col gap-6">
                {messages.map((message) => (
                  <Message key={message.id} message={message} streaming={Boolean(message.streaming)} />
                ))}
                <div ref={messagesEndRef} />
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
                <div className="mb-6 grid size-16 place-items-center rounded-[1.4rem] border border-violet-300/15 bg-gradient-to-br from-violet-400/15 to-indigo-400/5 text-violet-200 shadow-xl shadow-violet-950/20">
                  <Sparkles size={27} strokeWidth={1.6} />
                </div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-violet-300/80">Mulai percakapan</p>
                <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Ada yang bisa dibantu?</h2>
                <p className="mt-3 max-w-md text-sm leading-6 text-slate-500">
                  Tanyakan apa saja, jelajahi ide, atau mulai dari salah satu saran berikut.
                </p>
                <div className="mt-8 grid w-full max-w-2xl gap-2 sm:grid-cols-3">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => sendMessage(prompt)}
                      disabled={busy}
                      className="rounded-2xl border border-white/[0.07] bg-white/[0.025] px-4 py-3 text-left text-xs leading-5 text-slate-400 transition hover:border-violet-300/20 hover:bg-violet-400/[0.06] hover:text-slate-200 disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        <div className="shrink-0 px-3 pb-3 pt-2 sm:px-6 sm:pb-5">
          <div className="mx-auto max-w-4xl">
            <form
              onSubmit={handleSubmit}
              className="rounded-2xl border border-white/10 bg-[#12151f] p-2 shadow-xl shadow-black/10 transition focus-within:border-violet-300/35"
            >
              <div className="flex gap-1 px-2 pt-1">
                <button
                  type="button"
                  onClick={() => setGenerationMode('chat')}
                  disabled={busy}
                  aria-pressed={generationMode === 'chat'}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition ${
                    generationMode === 'chat'
                      ? 'bg-violet-400/15 text-violet-200'
                      : 'text-slate-500 hover:bg-white/[0.05] hover:text-slate-300'
                  }`}
                >
                  <Bot size={14} /> Chat
                </button>
                <button
                  type="button"
                  onClick={() => setGenerationMode('image')}
                  disabled={busy}
                  aria-pressed={generationMode === 'image'}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition ${
                    generationMode === 'image'
                      ? 'bg-violet-400/15 text-violet-200'
                      : 'text-slate-500 hover:bg-white/[0.05] hover:text-slate-300'
                  }`}
                >
                  <ImagePlus size={14} /> Gambar
                </button>
              </div>
              {generationMode === 'image' && (
                <p className="px-3 pt-1 text-[11px] leading-5 text-slate-500">
                  Gunakan model yang mendukung pembuatan gambar. Permintaan dikirim ke endpoint images.
                </p>
              )}
              <textarea
                ref={inputRef}
                value={input}
                onChange={handleInputChange}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    handleSubmit(event);
                  }
                }}
                rows={1}
                maxLength={100_000}
                disabled={busy || !config.endpointId || !config.model}
                placeholder={
                  !config.endpointId || !config.model
                    ? 'Tambahkan endpoint untuk mulai'
                    : generationMode === 'image'
                      ? 'Jelaskan gambar yang ingin dibuat...'
                      : 'Kirim pesan...'
                }
                aria-label="Tulis pesan"
                className="block max-h-40 min-h-11 w-full resize-none bg-transparent px-3 py-3 text-sm leading-6 text-slate-100 outline-none placeholder:text-slate-600 disabled:opacity-60"
              />
              <div className="flex items-center justify-between px-2 pb-1">
                <p className="text-[10px] text-slate-600">
                  Enter untuk kirim <span className="mx-1 text-slate-700">·</span> Shift + Enter untuk baris baru
                </p>
                <button
                  type="submit"
                  disabled={busy || !input.trim() || !config.endpointId || !config.model}
                  aria-label={busy ? 'Mengirim pesan' : generationMode === 'image' ? 'Buat gambar' : 'Kirim pesan'}
                  className="grid size-9 place-items-center rounded-xl bg-violet-500 text-white shadow-md shadow-violet-950/40 transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:bg-white/[0.07] disabled:text-slate-600 disabled:shadow-none"
                >
                  {busy ? <LoaderCircle size={17} className="animate-spin" /> : generationMode === 'image' ? <ImagePlus size={16} /> : <Send size={16} />}
                </button>
              </div>
            </form>
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.07] bg-[#0d0f17] px-3 py-2">
              <label className="flex min-w-0 flex-1 items-center gap-2">
                <span className="shrink-0 text-[11px] text-slate-500">Endpoint</span>
                <select
                  aria-label="Pilih endpoint"
                  value={config.endpointId}
                  onChange={(event) => selectEndpoint(event.target.value)}
                  disabled={!endpoints.length || busy}
                  className="min-w-0 flex-1 truncate bg-transparent py-1 text-xs text-slate-200 outline-none disabled:text-slate-600"
                >
                  {endpoints.length ? endpoints.map((endpoint) => (
                    <option key={endpoint.id} value={endpoint.id} className="bg-[#11141e]">
                      {endpoint.name}
                    </option>
                  )) : <option value="">Belum ada endpoint</option>}
                </select>
              </label>
              <span className="hidden h-5 w-px bg-white/[0.08] sm:block" />
              <label className="flex min-w-0 flex-1 items-center gap-2">
                <span className="shrink-0 text-[11px] text-slate-500">Model</span>
                <select
                  aria-label="Pilih model"
                  value={config.model}
                  onChange={(event) => updateConfig({ model: event.target.value })}
                  disabled={!endpoints.find((endpoint) => endpoint.id === config.endpointId)?.models.length || busy}
                  className="min-w-0 flex-1 truncate bg-transparent py-1 text-xs text-slate-200 outline-none disabled:text-slate-600"
                >
                  {(endpoints.find((endpoint) => endpoint.id === config.endpointId)?.models || []).map((model) => (
                    <option key={model} value={model} className="bg-[#11141e}">{model}</option>
                  ))}
                  {!config.model && <option value="">Pilih model</option>}
                </select>
              </label>
              <span className="hidden h-5 w-px bg-white/[0.08] sm:block" />
              <label className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500">Effort</span>
                <select
                  aria-label="Pilih effort reasoning"
                  value={config.effort}
                  onChange={(event) => updateConfig({ effort: event.target.value })}
                  disabled={busy}
                  className="bg-transparent py-1 text-xs text-slate-200 outline-none disabled:text-slate-600"
                >
                  {EFFORTS.map((effort) => (
                    <option key={effort} value={effort} className="bg-[#11141e}">
                      {effort[0].toUpperCase() + effort.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="Buka pengaturan"
                title="Buka pengaturan"
                className="ml-auto grid size-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-white/[0.07] hover:text-white"
              >
                <Settings2 size={15} />
              </button>
            </div>
            <p className="mt-2 text-center text-[10px] text-slate-600">
              AI dapat membuat kesalahan. Periksa kembali informasi penting.
            </p>
          </div>
        </div>
      </main>

      {settingsOpen && (
        <EndpointManagerDialog
          endpoints={endpoints}
          instructions={instructions}
          onClose={() => setSettingsOpen(false)}
          onEndpointsChange={handleEndpointsChange}
          onInstructionsChange={setInstructions}
        />
      )}
    </div>
  );
}
