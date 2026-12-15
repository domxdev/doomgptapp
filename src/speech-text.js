export function getSpeechText(markdown) {
  const lines = markdown.split("\n");
  const speechLines = [];
  let openFence = null;
  let inIndentedCode = false;

  for (const [index, line] of lines.entries()) {
    if (openFence) {
      const closingFence = line.match(/^ {0,3}(`+|~+)[ \t]*$/);
      if (
        closingFence
        && closingFence[1][0] === openFence.character
        && closingFence[1].length >= openFence.length
      ) {
        openFence = null;
      }
      continue;
    }

    const isIndentedCode = /^( {4}|\t)/.test(line);
    if (inIndentedCode) {
      if (!line.trim() || isIndentedCode) continue;
      inIndentedCode = false;
    }

    const openingFence = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (openingFence && !(openingFence[1][0] === "`" && openingFence[2].includes("`"))) {
      openFence = { character: openingFence[1][0], length: openingFence[1].length };
      continue;
    }

    if (isIndentedCode && (index === 0 || !lines[index - 1].trim())) {
      inIndentedCode = true;
      continue;
    }

    speechLines.push(line);
  }

  return speechLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
