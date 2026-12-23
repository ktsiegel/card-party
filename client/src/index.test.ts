/// <reference types="vite/client" />
import { expect, test } from 'vitest';
import page from '../index.html?raw';

test('the page has no inline code or style, which the live server forbids', () => {
  expect(page).toContain('/src/style.css');
  expect(page).not.toMatch(/<style|<script(?![^>]* src=)|\s(style|on\w+)=/i);
});
