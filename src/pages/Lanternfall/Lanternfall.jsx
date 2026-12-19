import React from 'react';
import './lanternfall.css';

// The game itself is a static page in public/lanternfall/ (plain canvas + JS, no build step).
// This route frames it inside the site and tells it where the backend is, so online play can
// reach the relay at <VITE_API_BASE_URL>/ws/lanternfall.
const Lanternfall = () => {
    const api = import.meta.env.VITE_API_BASE_URL || '';
    const src = `${import.meta.env.BASE_URL}lanternfall/index.html${api ? `?api=${encodeURIComponent(api)}` : ''}`;

    return (
        <div className="lanternfall-page">
            <iframe
                className="lanternfall-frame"
                src={src}
                title="Lanternfall"
                allow="gamepad; fullscreen; autoplay"
            />
        </div>
    );
};

export default Lanternfall;
