import { test, expect } from '@playwright/test';

test('production build supports two players, seat identity and guest reload', async ({ page, browser }) => {
  const guestContext = await browser.newContext(page.context().options);
  const guest = await guestContext.newPage();
  try {
    const errors = [];
    for (const [name, view] of [['host', page], ['guest', guest]]) {
      view.setDefaultTimeout(15_000);
      view.on('pageerror', (error) => errors.push(`${name}: ${error.message}`));
    }

    await page.goto('/');
    await page.getByRole('button', { name: 'Quick Play', exact: true }).click();
    await page.getByLabel('Your Name').fill('Alice');
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Waiting for Players', exact: true })).toBeVisible();
    const code = (await page.getByRole('group', { name: 'Room ID', exact: true }).locator('strong').textContent()).trim();
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    await expect(page.getByText('1 of 10', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start Game', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Start Game', exact: true }))
      .toHaveAccessibleDescription('At least 2 players are needed to start.');

    // A direct invite exercises Express's SPA fallback, not the client's Quick Play.
    await guest.goto(`/join?id=${code}`);
    // Bob joins unnamed first: Alice sees the placeholder, Start stays blocked.
    await expect(page.getByRole('list', { name: 'Players', exact: true })).toContainText('Choosing a name…');
    await expect(guest.getByRole('heading', { name: 'Risky Reign', exact: true })).toBeVisible();
    await guest.getByLabel('Your Name').fill('Bob');
    await guest.getByRole('button', { name: 'Confirm', exact: true }).click();
    for (const view of [page, guest]) {
      const roster = view.getByRole('list', { name: 'Players', exact: true });
      await expect(roster.getByRole('listitem')).toHaveCount(2);
      const first = roster.getByRole('listitem').nth(0);
      await expect(first).toContainText('Alice');
      await expect(first).toContainText('Host');
      await expect(roster.getByRole('listitem').nth(1)).toContainText('Bob');
      await expect(view.getByText('2 of 10', { exact: true })).toBeVisible();
    }
    await expect(page.getByRole('list', { name: 'Players', exact: true }))
      .toContainText('Alice (you)');
    await expect(guest.getByRole('list', { name: 'Players', exact: true }))
      .toContainText('Bob (you)');
    await expect(page.getByRole('heading', { name: 'Ready to Start', exact: true })).toBeVisible();
    await expect(guest.getByRole('heading', { name: 'Waiting for the Host', exact: true })).toBeVisible();
    const startButton = page.getByRole('button', { name: 'Start Game', exact: true });
    await expect(startButton).toBeEnabled();
    await expect(guest.getByRole('button', { name: 'Start Game', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Start Game', exact: true }).click();

    for (const view of [page, guest]) {
      await expect(view.getByRole('button', { name: 'Show players', exact: true })).toBeVisible();
    }
    // Each browser must identify its OWN seat: an equal roster does not prove it.
    for (const [name, view] of [['Alice', page], ['Bob', guest]]) {
      await view.getByRole('button', { name: 'Show players', exact: true }).click();
      await expect(view.getByRole('region', { name: 'Players', exact: true })).toContainText('Alice');
      await expect(view.getByRole('region', { name: 'Players', exact: true })).toContainText('Bob');
      await expect(view.getByRole('region', { name: 'Players', exact: true }).getByText(`${name} (you)`, { exact: true })).toBeVisible();
      await view.getByRole('button', { name: 'Hide players', exact: true }).click();
    }

    // The invite URL is rewritten to / before saved-session reconnection.
    await guest.reload();
    await expect(guest).toHaveURL('http://127.0.0.1:39001/');
    await expect(guest.getByRole('button', { name: 'Show players', exact: true })).toBeVisible();
    await guest.getByRole('button', { name: 'Show players', exact: true }).click();
    await expect(guest.getByRole('region', { name: 'Players', exact: true })).toContainText('Alice');
    await expect(guest.getByRole('region', { name: 'Players', exact: true })).toContainText('Bob');
    await expect(guest.getByRole('region', { name: 'Players', exact: true }).getByText('Bob (you)', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Show players', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Players', exact: true })).toContainText('Bob');
    expect(errors, errors.join('\n')).toEqual([]);
  } finally {
    await guestContext.close();
  }
});
