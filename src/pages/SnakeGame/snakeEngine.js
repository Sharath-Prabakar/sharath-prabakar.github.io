// Pure game rules for the snake game (no React, no randomness of its own).
export const GRID_SIZE = 20;

export const DIRECTIONS = {
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 }
};

const MAX_QUEUED_TURNS = 2;
const POINTS_PER_FOOD = 10;

const same = (a, b) => a.x === b.x && a.y === b.y;
const wrap = (n) => (n + GRID_SIZE) % GRID_SIZE;

const newSnake = (body) => ({ body, dir: DIRECTIONS.up, turns: [], score: 0, crashed: false });

const column = (x) => [{ x, y: 10 }, { x, y: 11 }, { x, y: 12 }];

// The two-player start is symmetrical, with the first food equally far from both heads.
const newRound = (players) => (players === 2
    ? { snakes: [newSnake(column(5)), newSnake(column(15))], food: { x: 10, y: 4 } }
    : { snakes: [newSnake([{ x: 10, y: 10 }])], food: { x: 15, y: 15 } });

export const createGame = (highScore = 0) => ({
    ...newRound(1),
    players: 1,
    status: 'menu', // menu | playing | over
    winner: null, // index of the winning snake; null on a draw or in single player
    wins: [0, 0],
    highScore
});

const placeFood = (snakes, random) => {
    const taken = new Set(snakes.flatMap(s => s.body.map(c => c.y * GRID_SIZE + c.x)));
    const free = [];
    for (let i = 0; i < GRID_SIZE * GRID_SIZE; i++) if (!taken.has(i)) free.push(i);
    if (free.length === 0) return null;
    const cell = free[Math.floor(random * free.length)];
    return { x: cell % GRID_SIZE, y: Math.floor(cell / GRID_SIZE) };
};

const turn = (state, player, dir) => {
    const snake = state.snakes[player];
    if (state.status !== 'playing' || !snake || snake.turns.length >= MAX_QUEUED_TURNS) return state;
    // Compare with the last queued turn, so two quick key presses can't reverse a snake into itself
    const heading = snake.turns.at(-1) ?? snake.dir;
    if ((dir.x !== 0) === (heading.x !== 0)) return state;
    return {
        ...state,
        snakes: state.snakes.map((s, i) => (i === player ? { ...s, turns: [...s.turns, dir] } : s))
    };
};

const tick = (state, random) => {
    if (state.status !== 'playing') return state;
    const { snakes: before, food } = state;

    // Move every snake first, then judge crashes, so neither player gets an advantage
    const moved = before.map(s => {
        const dir = s.turns[0] ?? s.dir;
        const head = { x: wrap(s.body[0].x + dir.x), y: wrap(s.body[0].y + dir.y) };
        const ate = food !== null && same(head, food);
        return {
            ...s,
            dir,
            turns: s.turns.slice(1),
            body: [head, ...(ate ? s.body : s.body.slice(0, -1))],
            score: s.score + (ate ? POINTS_PER_FOOD : 0)
        };
    });

    const hasCrashed = (snake, i) => moved.some((other, j) => {
        const head = snake.body[0];
        if (i === j) return other.body.slice(1).some(c => same(c, head));
        const swappedHeads = same(head, before[j].body[0]) && same(other.body[0], before[i].body[0]);
        return swappedHeads || other.body.some(c => same(c, head));
    });
    const snakes = moved.map((s, i) => ({ ...s, crashed: hasCrashed(s, i) }));

    const highScore = state.players === 1 ? Math.max(state.highScore, snakes[0].score) : state.highScore;

    if (snakes.some(s => s.crashed)) {
        const winner = state.players === 2 && !snakes.every(s => s.crashed)
            ? snakes.findIndex(s => !s.crashed)
            : null;
        return {
            ...state,
            // Show the board as it was just before the crash, so overlapping heads stay visible
            snakes: snakes.map((s, i) => ({ ...s, body: before[i].body })),
            highScore,
            status: 'over',
            winner,
            wins: state.wins.map((w, i) => (i === winner ? w + 1 : w))
        };
    }

    return {
        ...state,
        snakes,
        highScore,
        food: food && snakes.some(s => same(s.body[0], food)) ? placeFood(snakes, random) : food
    };
};

export const gameReducer = (state, action) => {
    switch (action.type) {
        case 'start':
            return { ...state, ...newRound(action.players), players: action.players, status: 'playing', winner: null };
        case 'menu':
            return { ...createGame(state.highScore) };
        case 'turn':
            return turn(state, action.player, action.dir);
        case 'tick':
            return tick(state, action.random);
        default:
            return state;
    }
};
