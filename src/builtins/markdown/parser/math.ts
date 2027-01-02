const LATEX_SYMBOLS: Record<string, string> = {
  '\\alpha': 'α',
  '\\beta': 'β',
  '\\gamma': 'γ',
  '\\delta': 'δ',
  '\\epsilon': 'ε',
  '\\varepsilon': 'ε',
  '\\theta': 'θ',
  '\\lambda': 'λ',
  '\\mu': 'μ',
  '\\pi': 'π',
  '\\rho': 'ρ',
  '\\sigma': 'σ',
  '\\tau': 'τ',
  '\\phi': 'φ',
  '\\varphi': 'φ',
  '\\psi': 'ψ',
  '\\omega': 'ω',
  '\\Gamma': 'Γ',
  '\\Delta': 'Δ',
  '\\Theta': 'Θ',
  '\\Lambda': 'Λ',
  '\\Sigma': 'Σ',
  '\\Phi': 'Φ',
  '\\Psi': 'Ψ',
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
  '\\supset': '⊃',
  '\\supseteq': '⊇',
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
  '\\cdots': '⋯',
  '\\dots': '…',
};

/**
 * Renders lightweight, zero-dependency LaTeX math expressions into clean typographic HTML
 * supporting fractions, square roots, Greek letters, mathematical operators,
 * superscripts, and subscripts.
 *
 * Accepts raw (unescaped) LaTeX input and escapes HTML characters exactly once.
 *
 * @param  expr
 *         Raw LaTeX expression without surrounding `$` or `$$` delimiters.
 * @returns XSS-safe HTML representation for `v-html` rendering.
 */
function escapeMathText(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderMathHtml(expr: string): string {
  let out = escapeMathText(String(expr ?? '').trim());

  // Fractions: \frac{num}{den} (supports nested fractions up to 3 levels)
  for (let pass = 0; pass < 3; pass++) {
    const next = out.replace(
      /\\frac\{([^{}]+)\}\{([^{}]+)\}/g,
      '<span class="vs-math-frac"><span class="vs-math-num">$1</span><span class="vs-math-den">$2</span></span>'
    );
    if (next === out) break;
    out = next;
  }

  // Square roots: \sqrt{x}
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, '√<span class="vs-math-sqrt">$1</span>');

  // Text spans: \text{...}
  out = out.replace(/\\text\{([^{}]+)\}/g, '<span class="vs-math-text">$1</span>');

  // Known LaTeX symbols & Greek letters
  out = out.replace(/\\[A-Za-z]+/g, (cmd) => LATEX_SYMBOLS[cmd] ?? cmd);

  // Superscripts & subscripts: x^{2n}, x^2, x_{i}, x_0
  out = out.replace(/\^\{([^{}]+)\}/g, '<sup>$1</sup>');
  out = out.replace(/\^([A-Za-z0-9+-])/g, '<sup>$1</sup>');
  out = out.replace(/_\{([^{}]+)\}/g, '<sub>$1</sub>');
  out = out.replace(/_([A-Za-z0-9+-])/g, '<sub>$1</sub>');

  // Unescape escaped LaTeX punctuation braces
  out = out.replace(/\\([{}_%$])/g, '$1');

  return out;
}
