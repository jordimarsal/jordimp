import type { Locale } from './i18n';
import type { PostBlock } from '../data/types';

const escapeCell = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const listItem = (item: string): string => `<li>${item}</li>`;

const listItems = (items: readonly string[]): string =>
  `<ul>${items.map(listItem).join('')}</ul>`;

const headCell = (cell: string): string => `<th>${escapeCell(cell)}</th>`;

const headRow = (cells: readonly string[]): string => `<tr>${cells.map(headCell).join('')}</tr>`;

const bodyCell = (cell: string): string => `<td>${escapeCell(cell)}</td>`;

const bodyRow = (row: readonly string[]): string => `<tr>${row.map(bodyCell).join('')}</tr>`;

const tableBody = (rows: readonly (readonly string[])[]): string =>
  `<tbody>${rows.map(bodyRow).join('')}</tbody>`;

export function renderPostBlock(block: PostBlock, lang: Locale): string {
  switch (block.kind) {
    case 'paragraph':
      return `<p>${block.html[lang]}</p>`;
    case 'list':
      return listItems(block.items[lang]);
    case 'subheading':
      return `<h3 id="${block.anchor}">${block.text[lang]}</h3>`;
    case 'table':
      return [
        '<div class="table-scroll"><table>',
        `<thead>${headRow(block.head)}</thead>`,
        tableBody(block.rows),
        '</table></div>',
      ].join('');
  }
}

export function renderPostBlocks(blocks: readonly PostBlock[], lang: Locale): string {
  return blocks.map((block) => renderPostBlock(block, lang)).join('');
}
