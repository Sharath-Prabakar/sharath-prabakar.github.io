import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './StockMatrix.css';

// US market holidays (NYSE full-day closures), 2025–2027.
const HOLIDAYS = new Set([
    '2025-01-01', '2025-01-09', '2025-01-20', '2025-02-17', '2025-04-18', '2025-05-26', '2025-06-19',
    '2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25',
    '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03',
    '2026-09-07', '2026-11-26', '2026-12-25',
    '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05',
    '2027-09-06', '2027-11-25', '2027-12-24',
]);

const STORAGE_KEY = 'stockMatrix.v1';
const API_URL = 'https://api.twelvedata.com/time_series';
const SYMBOLS_PER_CALL = 8; // Twelve Data free plan: 8 credits/minute, 1 credit per symbol
const AUTO_REFRESH_MS = 3 * 60 * 1000;
const DEFAULT_SYMBOLS = [
    { s: 'SPY', b: 720 }, { s: 'QQQ', b: 600 }, { s: 'TQQQ', b: 51 }, { s: 'SOXL', b: 41 }, { s: 'NVDA', b: 150 },
];

const pad = n => String(n).padStart(2, '0');
const toDateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function loadSaved() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    } catch {
        return {};
    }
}

function monthDays(ym, today) {
    const [y, m] = ym.split('-').map(Number);
    const count = new Date(y, m, 0).getDate();
    return Array.from({ length: count }, (_, i) => {
        const ds = `${ym}-${pad(i + 1)}`;
        const wd = new Date(y, m - 1, i + 1).getDay();
        return {
            n: i + 1,
            ds,
            closed: wd === 0 || wd === 6 || HOLIDAYS.has(ds),
            future: ds > today,
            isToday: ds === today,
        };
    });
}

function monthOptions(today, selected) {
    const out = [];
    const d = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 12, 1);
    for (let i = 0; i < 13; i++) {
        out.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
        d.setMonth(d.getMonth() + 1);
    }
    if (!out.includes(selected)) out.push(selected);
    return out;
}

const monthLabel = ym => {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
};

// Deterministic made-up prices, shown only until live data is loaded.
function samplePrice(sym, base, ds) {
    let h = 0;
    for (const c of sym) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const t = new Date(`${ds}T12:00`).getTime() / 864e5;
    const drift = Math.sin((t + (h % 97)) / 9) * 0.04 + Math.sin((t + (h % 13)) / 3.1) * 0.015;
    const mid = base * (1 + drift);
    const range = base * (0.006 + ((h + t * 7) % 10) / 1000);
    return { h: +(mid + range / 2).toFixed(2), l: +(mid - range / 2).toFixed(2) };
}

async function fetchMonth(symbols, ym, apiKey, onProgress) {
    const [y, m] = ym.split('-').map(Number);
    const next = new Date(y, m, 1);
    const start = `${ym}-01`;
    const end = `${next.getFullYear()}-${pad(next.getMonth() + 1)}-01`;
    const chunks = [];
    for (let i = 0; i < symbols.length; i += SYMBOLS_PER_CALL) chunks.push(symbols.slice(i, i + SYMBOLS_PER_CALL));

    const data = {};
    const errors = [];
    for (let ci = 0; ci < chunks.length; ci++) {
        if (ci > 0) {
            onProgress(`Waiting 61s for the per-minute limit… (${ci}/${chunks.length} batches done)`);
            await sleep(61000);
        }
        onProgress(`Fetching ${chunks[ci].join(', ')}…`);
        const params = new URLSearchParams({
            symbol: chunks[ci].join(','), interval: '1day', start_date: start, end_date: end,
            outputsize: '40', apikey: apiKey,
        });
        const res = await fetch(`${API_URL}?${params}`);
        const json = await res.json();
        if (json.status === 'error') {
            errors.push(json.message || 'API error');
            continue;
        }
        // One symbol returns a flat object; several return an object keyed by symbol.
        const bySymbol = chunks[ci].length === 1 ? { [chunks[ci][0]]: json } : json;
        for (const [sym, series] of Object.entries(bySymbol)) {
            if (!series || series.status === 'error' || !series.values) {
                errors.push(`${sym}: ${series?.message || 'no data'}`);
                continue;
            }
            data[sym] = {};
            for (const v of series.values) data[sym][v.datetime.slice(0, 10)] = { h: +v.high, l: +v.low };
        }
    }
    return { data, errors };
}

const StockMatrix = () => {
    const [saved] = useState(loadSaved);
    const today = useMemo(() => toDateStr(new Date()), []);
    const [symbols, setSymbols] = useState(saved.symbols ?? DEFAULT_SYMBOLS);
    const [month, setMonth] = useState(saved.month ?? today.slice(0, 7));
    const [keyInput, setKeyInput] = useState(saved.apiKey ?? '');
    const [apiKey, setApiKey] = useState(saved.apiKey ?? '');
    const [auto, setAuto] = useState(saved.auto ?? false);
    const [edits, setEdits] = useState(saved.edits ?? {});
    const [live, setLive] = useState({ month: null, data: {}, updatedAt: null });
    const [status, setStatus] = useState(null);
    const [editing, setEditing] = useState(null);
    const [draft, setDraft] = useState('');
    const [newSym, setNewSym] = useState('');
    const [newBase, setNewBase] = useState('');
    const requestId = useRef(0);
    const cancelEdit = useRef(false);

    useEffect(() => {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ symbols, month, apiKey, auto, edits }));
        } catch {
            // storage unavailable: settings just won't persist
        }
    }, [symbols, month, apiKey, auto, edits]);

    const symbolKey = symbols.map(x => x.s).join(',');

    const refresh = useCallback(async () => {
        if (!apiKey) {
            setStatus({ kind: 'err', msg: 'Enter your Twelve Data API key first.' });
            return;
        }
        const id = ++requestId.current;
        try {
            const { data, errors } = await fetchMonth(symbolKey.split(','), month, apiKey, msg => {
                if (id === requestId.current) setStatus({ kind: '', msg });
            });
            if (id !== requestId.current) return;
            if (Object.keys(data).length) {
                setLive({ month, data, updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
            }
            setStatus(errors.length ? { kind: 'err', msg: errors.join(' · ') } : null);
        } catch {
            if (id === requestId.current) {
                setStatus({ kind: 'err', msg: 'Couldn’t reach Twelve Data. Check your connection or API key and try again.' });
            }
        }
    }, [apiKey, month, symbolKey]);

    // Load on open, and again when the month, symbols or key change.
    useEffect(() => {
        if (!apiKey) return undefined;
        const t = setTimeout(refresh, 0);
        return () => clearTimeout(t);
    }, [apiKey, refresh]);

    useEffect(() => {
        if (!auto || !apiKey || month !== today.slice(0, 7)) return undefined;
        const t = setInterval(refresh, AUTO_REFRESH_MS);
        return () => clearInterval(t);
    }, [auto, apiKey, month, today, refresh]);

    const days = useMemo(() => monthDays(month, today), [month, today]);
    const hasLive = live.month === month && Object.keys(live.data).length > 0;

    const valueFor = (sym, base, ds, k) => {
        const edited = edits[`${sym}|${ds}|${k}`];
        if (edited != null) return { v: edited, edited: true };
        const fetched = hasLive ? live.data[sym]?.[ds] : null;
        if (fetched) return { v: fetched[k] };
        if (hasLive) return null;
        return { v: samplePrice(sym, base, ds)[k] };
    };

    const startEdit = (id, current) => {
        cancelEdit.current = false;
        setEditing(id);
        setDraft(current == null ? '' : String(current));
    };

    const commitEdit = () => {
        if (cancelEdit.current || !editing) {
            setEditing(null);
            return;
        }
        const v = parseFloat(draft);
        setEdits(prev => {
            const next = { ...prev };
            if (draft.trim() === '') delete next[editing];
            else if (!Number.isNaN(v)) next[editing] = v;
            return next;
        });
        setEditing(null);
    };

    const addSymbol = e => {
        e.preventDefault();
        const s = newSym.trim().toUpperCase().replace(/[^A-Z0-9.-]/g, '');
        if (!s || symbols.some(x => x.s === s)) return;
        setSymbols(prev => [...prev, { s, b: parseFloat(newBase) || 100 }]);
        setNewSym('');
        setNewBase('');
    };

    const removeSymbol = s => setSymbols(prev => prev.filter(x => x.s !== s));

    const copyCsv = async () => {
        const open = days.filter(d => !d.closed && !d.future);
        const rows = [['Symbol', 'Type', ...open.map(d => d.ds)]];
        for (const { s, b } of symbols) {
            for (const k of ['h', 'l']) {
                rows.push([s, k === 'h' ? 'High' : 'Low', ...open.map(d => {
                    const r = valueFor(s, b, d.ds, k);
                    return r ? (+r.v).toFixed(2) : '';
                })]);
            }
        }
        try {
            await navigator.clipboard.writeText(rows.map(r => r.join(',')).join('\n'));
            setStatus({ kind: 'ok', msg: 'Copied CSV to clipboard.' });
        } catch {
            setStatus({ kind: 'err', msg: 'Clipboard not available here.' });
        }
    };

    const renderCell = (s, b, d, k) => {
        if (d.closed) return <td key={d.ds} className="sm-closed">—</td>;
        const id = `${s}|${d.ds}|${k}`;
        const got = d.future
            ? (edits[id] != null ? { v: edits[id], edited: true } : null)
            : valueFor(s, b, d.ds, k);
        const cls = ['sm-cell', got ? `sm-${k}` : 'sm-empty', d.isToday && 'sm-today', got?.edited && 'sm-edited']
            .filter(Boolean).join(' ');
        if (editing === id) {
            return (
                <td key={d.ds} className={cls}>
                    <input
                        autoFocus
                        inputMode="decimal"
                        value={draft}
                        aria-label={`Edit ${s} ${k === 'h' ? 'high' : 'low'} on ${d.ds}`}
                        onChange={e => setDraft(e.target.value)}
                        onBlur={commitEdit}
                        onKeyDown={e => {
                            if (e.key === 'Enter') e.currentTarget.blur();
                            if (e.key === 'Escape') { cancelEdit.current = true; e.currentTarget.blur(); }
                        }}
                    />
                </td>
            );
        }
        return (
            <td key={d.ds} className={cls} onClick={() => startEdit(id, got?.v)}>
                {got ? (+got.v).toFixed(2) : '—'}
            </td>
        );
    };

    const extreme = (s, b, k) => {
        const vals = days.filter(d => !d.closed && !d.future)
            .map(d => valueFor(s, b, d.ds, k)).filter(Boolean).map(r => +r.v);
        if (!vals.length) return '—';
        return (k === 'h' ? Math.max(...vals) : Math.min(...vals)).toFixed(2);
    };

    let statusEl;
    if (status) statusEl = <div className={`sm-status ${status.kind ? `sm-status-${status.kind}` : ''}`}>{status.msg}</div>;
    else if (hasLive) statusEl = <div className="sm-status sm-status-ok"><b>Live data</b> · Twelve Data{live.updatedAt ? ` · updated ${live.updatedAt}` : ''}</div>;
    else statusEl = <div className="sm-status"><b>Sample data</b> — made-up prices for layout only. Add a free Twelve Data key below to load real highs and lows.</div>;

    return (
        <div className="sm-container">
            <div className="sm-card">
                <div className="sm-top">
                    <div>
                        <h1 className="sm-title">Multi-Stock Daily High / Low Matrix</h1>
                        <p className="sm-sub">Monthly breakdown by calendar day (1–31) · Click any price cell to edit</p>
                    </div>
                    <form className="sm-controls" onSubmit={addSymbol}>
                        <input value={newSym} onChange={e => setNewSym(e.target.value)} placeholder="Symbol (e.g. SNDK)" aria-label="Symbol" autoComplete="off" />
                        <input value={newBase} onChange={e => setNewBase(e.target.value)} placeholder="Base price ($)" aria-label="Base price for sample data" inputMode="decimal" />
                        <button className="sm-btn sm-btn-primary" type="submit">+ Add Symbol</button>
                        <select value={month} onChange={e => setMonth(e.target.value)} aria-label="Month">
                            {monthOptions(today, month).map(ym => <option key={ym} value={ym}>{monthLabel(ym)}</option>)}
                        </select>
                    </form>
                </div>

                <div className="sm-legend">
                    <span><i className="sm-dot sm-dot-h" />Day High (PDH)</span>
                    <span><i className="sm-dot sm-dot-l" />Day Low (PDL)</span>
                    <span><i className="sm-dot sm-dot-closed" />Weekend / Market Closed</span>
                    <span><i className="sm-dot sm-dot-today" />Today (updates live)</span>
                </div>

                {statusEl}

                <div className="sm-scroll">
                    <table className="sm-table">
                        <thead>
                            <tr>
                                <th className="sm-sym">Symbol</th>
                                <th className="sm-type">Type</th>
                                {days.map(d => (
                                    <th key={d.ds} className={[d.closed && 'sm-closed-head', d.isToday && 'sm-today'].filter(Boolean).join(' ')}>{d.n}</th>
                                ))}
                                <th>Month</th>
                            </tr>
                        </thead>
                        <tbody>
                            {symbols.map(({ s, b }) => ['h', 'l'].map(k => (
                                <tr key={`${s}-${k}`}>
                                    {k === 'h' && (
                                        <td className="sm-sym" rowSpan={2}>
                                            {s}
                                            <button type="button" className="sm-remove" onClick={() => removeSymbol(s)} aria-label={`Remove ${s}`}>×</button>
                                        </td>
                                    )}
                                    <td className={`sm-type sm-type-${k}`}>{k === 'h' ? 'High' : 'Low'}</td>
                                    {days.map(d => renderCell(s, b, d, k))}
                                    <td className={`sm-month sm-${k}`}>{extreme(s, b, k)}</td>
                                </tr>
                            )))}
                        </tbody>
                    </table>
                </div>
                <p className="sm-note">“Month” = highest high / lowest low so far this month. Dots mark cells you edited by hand; edits override fetched prices.</p>
            </div>

            <div className="sm-card sm-source">
                <h2>Live data source</h2>
                <p>
                    Uses the free <a href="https://twelvedata.com/register" target="_blank" rel="noopener noreferrer">Twelve Data</a> Basic
                    plan (800 credits/day, 8/min; 1 credit per symbol per refresh). Your key is kept in this browser only.
                    Today&apos;s column fills in from the in-progress daily bar and updates on each refresh.
                </p>
                <div className="sm-controls">
                    <input type="password" value={keyInput} onChange={e => setKeyInput(e.target.value)} placeholder="Twelve Data API key" aria-label="Twelve Data API key" autoComplete="off" />
                    <button
                        type="button"
                        className="sm-btn sm-btn-primary"
                        onClick={() => (keyInput.trim() === apiKey ? refresh() : setApiKey(keyInput.trim()))}
                    >
                        Fetch live prices
                    </button>
                    <label className="sm-check">
                        <input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> Auto-refresh every 3 min
                    </label>
                    <button type="button" className="sm-btn" onClick={copyCsv}>Copy as CSV</button>
                    <button type="button" className="sm-btn" onClick={() => setEdits({})}>Clear my edits</button>
                </div>
            </div>
        </div>
    );
};

export default StockMatrix;
