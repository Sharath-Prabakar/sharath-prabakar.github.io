import React, { useState, useEffect, useCallback } from 'react';
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;

const emptyForm = { shelf: 'currently-reading', title: '', author: '', link: '', imageUrl: '', dateRead: '' };
const today = () => new Date().toISOString().slice(0, 10);

const getShelf = (path) =>
    fetch(`${API_BASE_URL}/api/books/${path}`)
        .then(res => (res.ok ? res.json() : []))
        .then(data => (Array.isArray(data) ? data : []));

const BooksAdminModal = ({ isOpen, onClose }) => {
    const [currentlyReading, setCurrentlyReading] = useState([]);
    const [readBooks, setReadBooks] = useState([]);
    const [csvFile, setCsvFile] = useState(null);
    const [form, setForm] = useState(emptyForm);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState('');

    const loadShelves = useCallback(async () => {
        try {
            const [current, read] = await Promise.all([getShelf('currently-reading'), getShelf('read')]);
            setCurrentlyReading(current);
            setReadBooks(read);
        } catch {
            setError('Could not load shelves.');
        }
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;
        Promise.all([getShelf('currently-reading'), getShelf('read')])
            .then(([current, read]) => {
                if (cancelled) return;
                setCurrentlyReading(current);
                setReadBooks(read);
            })
            .catch(() => !cancelled && setError('Could not load shelves.'));
        return () => { cancelled = true; };
    }, [isOpen]);

    if (!isOpen) return null;

    const run = async (action, message) => {
        setBusy(true);
        setError('');
        setSuccess('');
        try {
            await action();
            if (message) setSuccess(message);
            await loadShelves();
        } catch (err) {
            setError(err.message || 'Something went wrong.');
        } finally {
            setBusy(false);
        }
    };

    const request = async (path, options) => {
        const res = await fetch(`${API_BASE_URL}/api/books/${path}`, options);
        if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || `Request failed (${res.status})`);
        }
        return res.status === 204 ? null : res.json();
    };

    const handleImport = (e) => {
        e.preventDefault();
        if (!csvFile) { setError('Choose the goodreads_library_export.csv file first.'); return; }
        if (!window.confirm('This replaces both shelves with the books in the CSV. Continue?')) return;
        const body = new FormData();
        body.append('file', csvFile);
        run(async () => {
            const result = await request('import', { method: 'POST', body });
            setSuccess(`Imported ${result.currentlyReading} currently reading and ${result.read} read this year (${result.skipped} skipped).`);
        });
    };

    const handleRefreshCovers = () =>
        run(async () => {
            const result = await request('covers/refresh', { method: 'POST' });
            setSuccess(`Checked ${result.checked} books without a cover, found ${result.found}.`);
        });

    const saveBook = (shelf, book) =>
        request(shelf, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(book),
        });

    const removeBook = (shelf, title) =>
        request(`${shelf}?title=${encodeURIComponent(title)}`, { method: 'DELETE' });

    const handleAdd = (e) => {
        e.preventDefault();
        if (!form.title.trim()) { setError('Title is required.'); return; }
        const { shelf, ...fields } = form;
        const book = { ...fields, title: fields.title.trim(), author: fields.author.trim() };
        if (shelf === 'read') book.dateRead = fields.dateRead || today();
        else delete book.dateRead;
        run(async () => {
            await saveBook(shelf, book);
            setForm(emptyForm);
        }, `Added "${book.title}".`);
    };

    const handleMarkRead = (book) =>
        run(async () => {
            await saveBook('read', { ...book, dateRead: today() });
            await removeBook('currently-reading', book.title);
        }, `Moved "${book.title}" to read.`);

    const handleDelete = (shelf, title) => {
        if (!window.confirm(`Remove "${title}" from this shelf?`)) return;
        run(() => removeBook(shelf, title), `Removed "${title}".`);
    };

    const update = (field) => (e) => setForm(prev => ({ ...prev, [field]: e.target.value }));

    const rowStyle = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '6px 0', borderBottom: '1px solid rgba(255,255,255,0.08)' };
    const smallBtn = { padding: '4px 10px', fontSize: '0.8rem', cursor: 'pointer', borderRadius: '6px', border: '1px solid #555', background: 'transparent', color: 'inherit' };

    const shelfList = (shelf, books) => (
        books.length === 0
            ? <div className="empty-msg">No books on this shelf.</div>
            : books.map(book => (
                <div key={book.title} style={rowStyle}>
                    <span>
                        {book.title}{book.author ? <span style={{ opacity: 0.6 }}> · {book.author}</span> : null}
                        {book.dateRead ? <span style={{ opacity: 0.6 }}> · {book.dateRead}</span> : null}
                    </span>
                    <span style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                        {shelf === 'currently-reading' && (
                            <button type="button" style={smallBtn} disabled={busy} onClick={() => handleMarkRead(book)}>✓ Finished</button>
                        )}
                        <button type="button" style={{ ...smallBtn, borderColor: '#e74c3c', color: '#ff7675' }} disabled={busy} onClick={() => handleDelete(shelf, book.title)}>🗑</button>
                    </span>
                </div>
            ))
    );

    return (
        <div className="popup-overlay">
            <div className="popup-content" onClick={(e) => e.stopPropagation()} style={{ maxHeight: '90vh', overflowY: 'auto' }}>
                <button className="close-btn" onClick={onClose}>×</button>
                <h2>Manage Books</h2>

                {error && <div className="error-message">{error}</div>}
                {success && <div className="success-message">{success}</div>}

                <form onSubmit={handleImport}>
                    <h3>Import from Goodreads</h3>
                    <p style={{ opacity: 0.7, fontSize: '0.85rem' }}>
                        Goodreads → My Books → Import and export → Export Library, then upload the CSV.
                        Replaces both shelves (read shelf keeps books read this year).
                    </p>
                    <div className="form-group">
                        <input type="file" accept=".csv,text/csv" onChange={(e) => setCsvFile(e.target.files[0] || null)} />
                    </div>
                    <button type="submit" className="submit-btn" disabled={busy}>
                        {busy ? 'Working...' : 'Import CSV'}
                    </button>
                </form>

                <form onSubmit={handleAdd} style={{ marginTop: '24px' }}>
                    <h3>Add a Book</h3>
                    <div className="form-group">
                        <label>Shelf</label>
                        <select value={form.shelf} onChange={update('shelf')}>
                            <option value="currently-reading">Currently reading</option>
                            <option value="read">Read</option>
                        </select>
                    </div>
                    <div className="form-group">
                        <label>Title *</label>
                        <input type="text" value={form.title} onChange={update('title')} required />
                    </div>
                    <div className="form-group">
                        <label>Author</label>
                        <input type="text" value={form.author} onChange={update('author')} />
                    </div>
                    <div className="form-group">
                        <label>Goodreads link</label>
                        <input type="url" value={form.link} onChange={update('link')} placeholder="https://www.goodreads.com/book/show/..." />
                    </div>
                    <div className="form-group">
                        <label>Cover image URL</label>
                        <input type="url" value={form.imageUrl} onChange={update('imageUrl')} placeholder="Leave blank to find one automatically" />
                    </div>
                    {form.shelf === 'read' && (
                        <div className="form-group">
                            <label>Date read</label>
                            <input type="date" value={form.dateRead} onChange={update('dateRead')} />
                        </div>
                    )}
                    <button type="submit" className="submit-btn" disabled={busy}>
                        {busy ? 'Working...' : 'Add Book'}
                    </button>
                </form>

                <div style={{ marginTop: '24px' }}>
                    <h3>Covers</h3>
                    <p style={{ opacity: 0.7, fontSize: '0.85rem' }}>
                        Looks up covers again for books that have none (Open Library, then Google Books if configured).
                    </p>
                    <button type="button" className="submit-btn" disabled={busy} onClick={handleRefreshCovers}>
                        {busy ? 'Working...' : 'Find Missing Covers'}
                    </button>
                </div>

                <div style={{ marginTop: '24px' }}>
                    <h3>Currently Reading ({currentlyReading.length})</h3>
                    {shelfList('currently-reading', currentlyReading)}
                    <h3 style={{ marginTop: '16px' }}>Read ({readBooks.length})</h3>
                    {shelfList('read', readBooks)}
                </div>
            </div>
        </div>
    );
};

export default BooksAdminModal;
