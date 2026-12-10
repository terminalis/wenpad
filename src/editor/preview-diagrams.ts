import mermaid from 'mermaid';
let next = 0;
/** Pie slices, git branches, plots, radar curves and Venn sets take these in turn. */
const series = ['--accent', '--syntax-keyword', '--syntax-string', '--syntax-url', '--syntax-number', '--danger',
  '--syntax-comment', '--muted'];
/** Replace each diagram's source with Mermaid's SVG; a diagram Mermaid cannot parse keeps its source. */
export async function renderDiagrams(figures: HTMLElement[]) {
  // Preview can close while this module loads; a detached figure has no colours to read.
  if (!figures[0].isConnected) return;
  const palette = getComputedStyle(figures[0]), colour = (name: string) => palette.getPropertyValue(name);
  const fills = Array.from({ length: 12 }, (_, i) => colour(series[i % series.length]));
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    themeCSS: `
      [class*="section-edge"] { stroke: ${colour('--accent')}; }
      [class*="bar-plot"] rect { fill-opacity: .5; }
      ${fills.map((fill, i) => `.radarCurve-${i}, .radarLegendBox-${i} { fill: ${fill}; stroke: ${fill}; }`).join('')}`,
    themeVariables: {
      background: colour('--surface'),
      tertiaryColor: colour('--surface'),
      primaryColor: colour('--code'),
      primaryTextColor: colour('--ink'),
      titleColor: colour('--ink'),
      noteTextColor: colour('--ink'),
      primaryBorderColor: colour('--accent'),
      lineColor: colour('--muted'),
      secondaryColor: colour('--warm'),
      noteBkgColor: colour('--warm'),
      noteBorderColor: colour('--line'),
      rowOdd: colour('--surface'),
      doneTaskBkgColor: colour('--warm'),
      activeTaskBkgColor: colour('--selected'),
      critBkgColor: colour('--removed'),
      critBorderColor: colour('--danger'),
      branchLabelColor: colour('--action-ink'),
      pieSectionTextColor: colour('--action-ink'),
      pieOpacity: '1',
      taskTextClickableColor: colour('--ink'),
      archGroupBorderColor: colour('--muted'),
      archEdgeColor: colour('--muted'),
      archEdgeArrowColor: colour('--muted'),
      secondaryBorderColor: colour('--muted'),
      tertiaryBorderColor: colour('--muted'),
      wardleyEvolutionColor: colour('--danger'),
      secondBkg: colour('--warm'),
      labelBackground: colour('--warm'),
      emSwimlaneBackgroundOdd: colour('--warm'),
      emSwimlaneBackgroundStroke: colour('--line'),
      ...Object.fromEntries(['Ui', 'Processor', 'ReadModel', 'Command', 'Event'].map(box => [`em${box}Fill`, colour('--code')])),
      cynefin: {
        complexBg: colour('--selected'),
        complicatedBg: colour('--code'),
        clearBg: colour('--added'),
        chaoticBg: colour('--removed'),
        confusionBg: colour('--warm'),
        cliffColor: colour('--danger'),
      },
      xyChart: { plotColorPalette: fills.join() },
      packet: {
        startByteColor: colour('--ink'),
        endByteColor: colour('--ink'),
        labelColor: colour('--ink'),
        titleColor: colour('--ink'),
        blockStrokeColor: colour('--ink'),
        blockFillColor: colour('--code'),
      },
      ...Object.fromEntries(fills.flatMap((fill, i) =>
        [['pie' + (i + 1), fill], ['venn' + (i + 1), fill], ['git' + i, fill], ['cScale' + i, colour('--line')]])),
      useGradient: false,
      dropShadow: 'none',
    },
  });
  for (const figure of figures) {
    try {
      const { svg } = await mermaid.render('wenpad-diagram-' + ++next, figure.dataset.mermaid ?? '');
      figure.innerHTML = svg;
    } catch {
      // The coloured source already inside the figure stays visible.
    }
  }
}
