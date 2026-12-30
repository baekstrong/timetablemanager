import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 달력 아래 설명의 점은 배경색으로만 그린다. 글자(●)까지 넣으면 두 겹으로 어긋나 보인다.
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const css = read('./HoldingManager.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selectors: selector.split(',').map(item => item.trim()), body,
}));

describe.each([
    ['HoldingManager.jsx', ['class', 'makeup', 'holding', 'absence', 'holiday', 'selected']],
    ['HolidayManager.jsx', ['holiday', 'holding', 'selected']],
])('%s 달력 설명의 색 점', (file, kinds) => {
    const source = read(`./${file}`);

    it('점 안에 글자나 따로 정한 색이 없다', () => {
        const dots = source.match(/<span className="legend-dot[^>]*>/g);
        expect(dots).toEqual(kinds.map(kind => `<span className="legend-dot ${kind}" />`));
    });

    it.each(kinds)('%s 점은 정해진 색 배경을 가진다', kind => {
        const matched = rules.filter(rule => rule.selectors.includes(`.legend-dot.${kind}`));
        expect(matched).toHaveLength(1);
        expect(matched[0].body.trim()).toMatch(/^background: var\(--(accent|caution|error)\);$/);
    });
});

it('구형 사파리(15)가 모르는 color-mix로 휴일 표시 바탕이 사라지지 않게 한다', () => {
    expect(css).not.toContain('color-mix');
});
