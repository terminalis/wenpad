// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest';
import type { DeviceCode, SignInEnd } from '../../src/native/github';
import { signIn, signedIn } from '../../src/native/sign-in';
import { buttonNamed, octocat, openDialog, useDom, useGitHubStand } from './stand-ins';

beforeEach(useDom);
const code = () => document.querySelector('.sign-in-code')?.textContent;

test('Cancel stops the sign-in', async () => {
  const stand = useGitHubStand({ deviceWait: vi.fn(() => new Promise<SignInEnd>(() => {})) });
  const signing = signIn({ workflow: true });
  await vi.waitFor(() => expect(code()).toBe('WDJB-MJHT'));
  expect(stand.deviceCode).toHaveBeenCalledWith(true);
  buttonNamed('Cancel', openDialog()!)!.click();
  expect(await signing).toBeNull();
  expect(stand.cancelSignIn).toHaveBeenCalled();
});

test('a code that arrives after Cancel is given up, neither copied nor waited on', async () => {
  let give!: (device: DeviceCode) => void;
  const stand = useGitHubStand({ deviceCode: vi.fn(() => new Promise<DeviceCode>(resolve => { give = resolve; })) });
  const signing = signIn();
  buttonNamed('Cancel', openDialog()!)!.click();
  expect(await signing).toBeNull();
  give({ userCode: 'WDJB-MJHT', verificationUri: 'https://github.com/login/device', expiresIn: 900 });
  await vi.waitFor(() => expect(stand.cancelSignIn).toHaveBeenCalledTimes(2));
  expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  expect(stand.deviceWait).not.toHaveBeenCalled();
});

test('an action GitHub wanted a sign-in for carries on once the writer is signed in', async () => {
  let finish!: (end: SignInEnd) => void;
  useGitHubStand({ deviceWait: vi.fn(() => new Promise<SignInEnd>(resolve => { finish = resolve; })) });
  const run = vi.fn().mockRejectedValueOnce({ kind: 'refused' }).mockResolvedValueOnce('pushed');
  const done = signedIn(run);
  await vi.waitFor(() => expect(document.body.textContent).toContain('GitHub no longer accepts'));
  finish({ kind: 'signedIn', account: octocat, remembered: true });
  expect(await done).toBe('pushed');
  expect(run).toHaveBeenCalledTimes(2);
});
