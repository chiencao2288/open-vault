import { escapeHtml } from './escape';

const LATEX_SYMBOLS: Record<string, string> = {
  '\\alpha': 'α',
  '\\beta': 'β',
  '\\gamma': 'γ',
  '\\delta': 'δ',
  '\\epsilon': 'ε',
  '\\theta': 'θ',
  '\\lambda': 'λ',
  '\\mu': 'μ',
  '\\pi': 'π',
  '\\sigma': 'σ',
  '\\tau': 'τ',
  '\\phi': 'φ',
  '\\omega': 'ω',
  '\\Delta': 'Δ',
  '\\Sigma': 'Σ',
  '\\Omega': 'Ω',
  '\\Pi': 'Π',
  '\\infty': '∞',
  '\\sum': '∑',
  '\\prod': '∏',
  '\\int': '∫',
  '\\partial': '∂',
  '\\nabla': '∇',
  '\\pm': '±',
  '\\mp': '∓',
  '\\times': '×',
  '\\cdot': '·',
  '\\div': '÷',
  '\\neq': '≠',
  '\\ne': '≠',
  '\\leq': '≤',
  '\\le': '≤',
  '\\geq': '≥',
  '\\ge': '≥',
  '\\approx': '≈',
  '\\equiv': '≡',
  '\\in': '∈',
  '\\notin': '∉',
  '\\subset': '⊂',
  '\\subseteq': '⊆',
  '\\cup': '∪',
  '\\cap': '∩',
  '\\forall': '∀',
  '\\exists': '∃',
  '\\rightarrow': '→',
  '\\to': '→',
  '\\leftarrow': '←',
  '\\leftrightarrow': '↔',
  '\\Rightarrow': '⇒',
  '\\Leftarrow': '⇐',
  '\\Leftrightarrow': '⇔',
  '\\ldots': '…',
  '\\dots': '…',
};

/**
 * Renders lightweight, zero-dependency LaTeX math expressions into clean typographic HTML
 * (fractions, roots, Greek letters, operators, superscripts, and subscripts).
 *
 * @param expr - Raw LaTeX expression without surrounding `$` delimiters.
 * @returns XSS-safe HTML representation.
 */
export function renderMathHtml(expr: string): string {
  let out = escapeHtml(expr.trim());

  // Fractions: \frac{num}{den}
  out = out.replace(
    /\\frac\{([^{}]+)\}\{([^{}]+)\}/g,
    '<span class="vs-math-frac"><span class="vs-math-num">$1</span><span class="vs-math-den">$2</span></span>'
  );

  // Square roots: \sqrt{x}
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, '√<span class="vs-math-sqrt">$1</span>');

  // Text spans: \text{...}
  out = out.replace(/\\text\{([^{}]+)\}/g, '<span class="vs-math-text">$1</span>');

  // Known symbols
  out = out.replace(/\\[A-Za-z]+/g, (cmd) => LATEX_SYMBOLS[cmd] ?? cmd);

  // Superscripts & subscripts: x^{2n}, x^2, x_{i}, x_0
  out = out.replace(/\^\{([^{}]+)\}/g, '<sup>$1</sup>');
  out = out.replace(/\^([A-Za-z0-9+-])/g, '<sup>$1</sup>');
  out = out.replace(/_\{([^{}]+)\}/g, '<sub>$1</sub>');
  out = out.replace(/_([A-Za-z0-9+-])/g, '<sub>$1</sub>');

  // Strip leftover formatting braces
  out = out.replace(/\\([{}_%])/g, '$1');

  return out;
}
