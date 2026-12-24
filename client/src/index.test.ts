/// <reference types="vite/client" />
import { expect, test } from 'vitest';
import feedback from '../feedback.html?raw';
import index from '../index.html?raw';

test.each([index, feedback])('the page has no inline code or style, which the live server forbids', (page) => {
  expect(page).toMatch(/"\/src\/[\w-]+\.css"/);
  expect(page).not.toMatch(/<style|<script(?![^>]* src=)|\s(style|on\w+)=/i);
});
