import { test, expect } from '@playwright/test';
import { getSpecAccount, TEST_PASSWORD, ensureAccounts } from './helpers/test-accounts'

const SPEC_USER = getSpecAccount('rename-test.spec.ts')

test.describe('File Rename with open tab', () => {
  test('rename an open file should update tab title and keep content', async ({ page }) => {
    await ensureAccounts()
    // Go to app
    await page.goto('http://localhost:5173');

    // Login
    await page.getByRole('textbox', { name: 'Username' }).fill(SPEC_USER);
    await page.getByRole('textbox', { name: 'Password' }).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Login' }).click();

    // Wait for workspace to load
    await page.waitForSelector('.tree-content', { timeout: 10000 });

    // Create a test file for renaming - we need it already exists
    // Let's assume we're testing on an existing project that has src/main.rs
    // Wait a bit for tree to render
    await page.waitForTimeout(2000);

    // Find main.rs in tree and open it
    const mainRsNode = page.getByText('main.rs').first();
    await expect(mainRsNode).toBeVisible({ timeout: 5000 });
    await mainRsNode.click();

    // Wait for tab to open
    await page.waitForSelector('.tab:has-text("main.rs")');
    await page.waitForTimeout(1000);

    console.log('✓ File opened, tab exists with title "main.rs"');

    // Verify tab title is correct
    const tab = page.locator('.tab:has-text("main.rs")');
    await expect(tab).toHaveClass(/active/);

    // Get content (should not be empty)
    const editor = page.locator('.monaco-editor');
    await expect(editor).toBeVisible();
    await page.waitForTimeout(1000);

    console.log('✓ Editor is visible, content should be loaded');

    // Right click on main.rs in project tree to get context menu
    const treeNode = page.getByText('main.rs').first();
    await treeNode.click({ button: 'right' });

    // Click Rename in context menu
    const renameItem = page.getByText('重命名');
    await expect(renameItem).toBeVisible();
    await renameItem.click();

    // Wait for rename dialog, enter new name
    const dialogInput = page.getByRole('dialog').getByRole('textbox');
    await expect(dialogInput).toBeVisible();
    await dialogInput.fill('main-renamed.rs');

    // Click confirm
    await page.getByRole('button', { name: '确认' }).click();

    // Wait for rename to complete
    await page.waitForTimeout(1500);

    console.log('✓ Rename confirmed, waiting for UI update');

    // Check: old tab title "main.rs" should be gone
    const oldTab = page.locator('.tab:has-text("main.rs")');
    await expect(oldTab).toHaveCount(0);

    // Check: new tab title "main-renamed.rs" should exist and be active
    const newTab = page.locator('.tab:has-text("main-renamed.rs")');
    await expect(newTab).toBeVisible();
    await expect(newTab).toHaveClass(/active/);

    console.log('✓ Tab title updated to "main-renamed.rs"');

    // Check: editor is still visible, content is not empty
    await expect(editor).toBeVisible();
    const content = await page.locator('.monaco-editor .view-lines').textContent();
    expect(content?.length).toBeGreaterThan(10);

    console.log('✓ Editor still has content, not empty');

    // Check: file tree has the new name
    const newNode = page.getByText('main-renamed.rs');
    await expect(newNode).toBeVisible();

    console.log('✓ File tree updated with new name');

    // Done
    await page.screenshot({ path: 'e2e/screenshots/rename-success.png' });
    console.log('✅ All checks passed!');
  });
});
