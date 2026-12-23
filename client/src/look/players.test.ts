import { expect, test } from 'vitest';
import { AVATARS, type AvatarName } from './avatars';
import { isGolfer, nextAnimal } from './players';

test('tapping one player shows every animal that is not already at the table', () => {
  const others: AvatarName[] = [AVATARS[1], AVATARS[3], AVATARS[6]];
  const shown = new Set<AvatarName>();
  let current: AvatarName = AVATARS[0];
  for (let taps = 0; taps < AVATARS.length; taps++) {
    current = nextAnimal(current, [current, ...others]);
    shown.add(current);
  }
  expect(shown).toEqual(new Set(AVATARS.filter((name) => !others.includes(name))));
});

test('only the golfers golf', () => {
  expect(['varun', ' Varun ', 'VKG', 'You', 'varuna', ''].map(isGolfer)).toEqual([true, true, true, false, false, false]);
});
