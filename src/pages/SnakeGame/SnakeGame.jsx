import React, { useEffect, useReducer } from 'react';
import { createGame, DIRECTIONS, gameReducer, GRID_SIZE } from './snakeEngine';
import './SnakeGame.css';

const TICK_MS = 150;
const HIGH_SCORE_KEY = 'snakeHighScore';

const WASD = { w: 'up', a: 'left', s: 'down', d: 'right' };
const ARROWS = { arrowup: 'up', arrowleft: 'left', arrowdown: 'down', arrowright: 'right' };

const initGame = () => createGame(Number(localStorage.getItem(HIGH_SCORE_KEY)) || 0);

const ControlPad = ({ player, labels, onTurn }) => {
    // pointerdown instead of click, so both players can press at the same time on a touch screen
    const button = (name) => (
        <button
            type="button"
            className={`ctrl-btn ${name}`}
            aria-label={`Player ${player + 1} ${name}`}
            onPointerDown={() => onTurn(player, name)}
        >
            {labels[name]}
        </button>
    );
    return (
        <div className={`mobile-controls p${player + 1}`}>
            {button('up')}
            <div className="row">
                {button('left')}
                {button('right')}
            </div>
            {button('down')}
        </div>
    );
};

const Stat = ({ label, value, className = '' }) => (
    <div className={`stat-item ${className}`}>
        <span className="label">{label}</span>
        <span className="value">{value}</span>
    </div>
);

const SnakeGame = () => {
    const [game, dispatch] = useReducer(gameReducer, undefined, initGame);
    const { snakes, food, players, status, winner, wins, highScore } = game;
    const playing = status === 'playing';
    const twoPlayer = players === 2;

    const start = (count) => dispatch({ type: 'start', players: count });
    const onTurn = (player, name) => dispatch({ type: 'turn', player, dir: DIRECTIONS[name] });

    useEffect(() => {
        if (!playing) return;
        const id = setInterval(() => dispatch({ type: 'tick', random: Math.random() }), TICK_MS);
        return () => clearInterval(id);
    }, [playing]);

    useEffect(() => {
        if (!playing) return;
        const handleKeyDown = (e) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const key = e.key.toLowerCase();
            const name = WASD[key] ?? ARROWS[key];
            if (!name) return;
            e.preventDefault();
            // Solo: both key sets steer the one snake. Two players: the arrows belong to player 2.
            const player = twoPlayer && ARROWS[key] ? 1 : 0;
            dispatch({ type: 'turn', player, dir: DIRECTIONS[name] });
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [playing, twoPlayer]);

    useEffect(() => {
        if (highScore > 0) localStorage.setItem(HIGH_SCORE_KEY, highScore);
    }, [highScore]);

    const cells = new Map();
    if (food) cells.set(food.y * GRID_SIZE + food.x, 'food');
    snakes.forEach((snake, i) => {
        // Draw tail to head so the head always ends up on top
        for (let n = snake.body.length - 1; n >= 0; n--) {
            const { x, y } = snake.body[n];
            cells.set(y * GRID_SIZE + x, `snake p${i + 1} ${n === 0 ? 'head' : ''} ${snake.crashed ? 'crashed' : ''}`);
        }
    });

    let resultText = 'System Failure';
    let resultClass = '';
    if (twoPlayer) {
        resultText = winner === null ? "It's a Draw" : `Player ${winner + 1} Wins`;
        resultClass = winner === null ? 'draw' : `p${winner + 1}`;
    }

    return (
        <div className="snake-page-container">
            <header className="snake-page-header">
                <h1 className="snake-page-title">SNAKE GAME</h1>
                <p className="snake-page-tagline">Classic Arcade Experience</p>
            </header>

            <div className="snake-game-card">
                <div className="snake-game-container">
                    <div className="game-stats">
                        {twoPlayer ? (
                            <>
                                <Stat label="Player 1" value={snakes[0].score} className="p1" />
                                <Stat label="Wins" value={`${wins[0]} - ${wins[1]}`} />
                                <Stat label="Player 2" value={snakes[1].score} className="p2" />
                            </>
                        ) : (
                            <>
                                <Stat label="Score" value={snakes[0].score} />
                                <Stat label="High" value={highScore} />
                            </>
                        )}
                    </div>

                    <div className="game-viewport">
                        <div className="game-grid">
                            {Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, i) => (
                                <div key={i} className={`grid-cell ${cells.get(i) ?? ''}`} />
                            ))}
                        </div>

                        {status === 'menu' && (
                            <div className="game-overlay">
                                <button type="button" onClick={() => start(1)} className="btn-game">1 Player</button>
                                <button type="button" onClick={() => start(2)} className="btn-game">2 Players</button>
                                <div className="wasd-hint">
                                    <div><strong className="p1">Player 1</strong> W A S D</div>
                                    <div><strong className="p2">Player 2</strong> Arrow keys</div>
                                </div>
                            </div>
                        )}

                        {status === 'over' && (
                            <div className="game-overlay" role="status">
                                <div className={`game-over-text ${resultClass}`}>{resultText}</div>
                                <button type="button" onClick={() => start(players)} className="btn-game">
                                    {twoPlayer ? 'Rematch' : 'Retry'}
                                </button>
                                <button type="button" onClick={() => dispatch({ type: 'menu' })} className="btn-game secondary">
                                    Change Mode
                                </button>
                            </div>
                        )}
                    </div>

                    {twoPlayer && <p className="game-rule">Make the other snake crash first. Walls wrap around.</p>}

                    <div className={`control-pads ${twoPlayer ? 'two-player' : ''}`}>
                        <ControlPad player={0} labels={{ up: 'W', left: 'A', right: 'D', down: 'S' }} onTurn={onTurn} />
                        {twoPlayer && (
                            <ControlPad player={1} labels={{ up: '↑', left: '←', right: '→', down: '↓' }} onTurn={onTurn} />
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default SnakeGame;
