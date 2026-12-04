// Canned demo: a top diagram and one sub-diagram per box, so the whole
// pull-open move can be tried with no model call.

const chain = (n) => Array.from({ length: n - 1 }, (_, i) => ({ from: `b${i + 1}`, to: `b${i + 2}` }));
const boxes = (labels) => labels.map((label, i) => ({ id: `b${i + 1}`, label }));

export const DEMO = {
  title: 'How an LLM Works',
  boxes: boxes(['Text Input', 'Tokens', 'Embeddings', 'Transformer', 'Next Token']),
  links: [...chain(5), { from: 'b5', to: 'b1' }],
};

// Keyed by box label.
export const DEMO_CHILDREN = {
  'Text Input': {
    title: 'Text Input',
    boxes: boxes(['System Prompt', 'Chat History', 'Your Message', 'Context Window']),
    links: [{ from: 'b1', to: 'b4' }, { from: 'b2', to: 'b4' }, { from: 'b3', to: 'b4' }],
  },
  Tokens: {
    title: 'Tokens',
    boxes: boxes(['Raw Text', 'Tokenizer', 'Subword Pieces', 'Token IDs']),
    links: chain(4),
  },
  Embeddings: {
    title: 'Embeddings',
    boxes: boxes(['Token IDs', 'Lookup Table', 'Meaning Vectors', 'Position Info', 'Model Input']),
    links: [...chain(3), { from: 'b3', to: 'b5' }, { from: 'b4', to: 'b5' }],
  },
  Transformer: {
    title: 'Transformer',
    boxes: boxes(['Input Vectors', 'Self Attention', 'Feed Forward', 'Many Layers', 'Output Scores']),
    links: [...chain(5), { from: 'b4', to: 'b2' }],
  },
  'Next Token': {
    title: 'Next Token',
    boxes: boxes(['Output Scores', 'Probabilities', 'Sampling', 'Chosen Token', 'Append And Repeat']),
    links: chain(5),
  },
};

// W: "How this works", the app explaining itself. Facts only from the build brief, no numbers
// that were never measured.
export const HOW = {
  title: 'How This Works',
  boxes: boxes(['Webcam', 'MediaPipe', 'Gestures', 'Claude Code', 'Diagram']),
  links: chain(5),
};

export const HOW_CHILDREN = {
  Webcam: {
    title: 'Webcam',
    boxes: boxes(['4K Camera', 'Mirrored Picture', 'Tracker Copy']),
    links: chain(3),
  },
  // A live pane instead of a sub-diagram (live.js): his hands as the model sees them.
  MediaPipe: { live: 'hands' },
  Gestures: {
    title: 'Gestures',
    boxes: boxes(['Pinch', 'Grab And Throw', 'Pull Open', 'Clap']),
    links: [{ from: 'b1', to: 'b2' }, { from: 'b1', to: 'b3' }],
  },
  // A live pane: the JSON the model returned for the last typed or spoken diagram.
  'Claude Code': { live: 'json' },
  Diagram: {
    title: 'Diagram',
    boxes: boxes(['Glass Panes', 'Arrows', 'Light Pulses']),
    links: chain(3),
  },
};
