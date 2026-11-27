<script lang="ts">
  import { Check, ExternalLink, RefreshCw, User } from 'lucide-svelte';
  import { invoke } from '@/desktop/api';
  import {
    useYtAuth,
    useRefreshYtAuth,
    useSetConnected,
    useSelectChannel,
  } from '@/extension/useYtAuth';
  import type { StepProps } from '../steps';

  let { onBusyChange }: StepProps = $props();
  const youtube = useYtAuth();
  const refresh = useRefreshYtAuth();
  const connect = useSetConnected();
  const select = useSelectChannel();
  const auth = $derived(youtube.current.state === 'ready' ? youtube.current.auth : null);
  const signedIn = $derived(!!(auth?.signedIn && auth.active));
  const activeAccount = $derived(
    auth?.accounts.find((account) => account.authUser === auth.active?.authUser),
  );
  const activeAvatar = $derived(auth?.active?.avatarUrl ?? activeAccount?.avatarUrl ?? null);
  let opening = $state(false);
  let problem = $state('');
  const busy = $derived(opening || refresh.isPending || connect.isPending || select.isPending);
  $effect(() => {
    onBusyChange?.(busy);
  });

  async function signIn() {
    opening = true;
    problem = '';
    try {
      if (auth?.browserSignedIn && !auth.connected) await connect.mutateAsync(true);
      else await invoke('desktop_sign_in', { provider: 'youtube' });
      await refresh.mutateAsync(undefined);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    } finally {
      opening = false;
    }
  }
</script>

<section class="youtube-account" aria-label="YouTube account">
  <div class="account-avatar">
    {#if signedIn && activeAvatar}
      <img src={activeAvatar} alt="" />
    {:else}<User size={28} strokeWidth={1.7} />{/if}
  </div>
  <div class="account-copy">
    <h2>{signedIn ? auth?.active?.name : 'Your music starts here'}</h2>
    <p>
      {signedIn
        ? (auth?.active?.handle ?? 'YouTube Music account connected')
        : 'Connect your Google account to listen with YouTube Music.'}
    </p>
  </div>
  {#if signedIn}<span class="connected"><Check size={16} />Connected</span>{/if}
</section>

{#if signedIn}
  {#if (auth?.accounts.flatMap((account) => account.channels).length ?? 0) > 1}
    <div class="profiles">
      <h3>Listen as</h3>
      {#each auth?.accounts ?? [] as account}
        {#each account.channels as channel (channel.id)}
          {@const avatarUrl = channel.avatarUrl ?? (!channel.brand ? account.avatarUrl : null)}
          <button
            class="profile"
            class:selected={channel.id === auth?.active?.id}
            disabled={busy}
            aria-pressed={channel.id === auth?.active?.id}
            onclick={() => select.mutate(channel.id)}
          >
            <span class="profile-main">
              <span class="profile-avatar">
                {#if avatarUrl}
                  <img src={avatarUrl} alt="" />
                {:else}<User size={18} strokeWidth={1.7} />{/if}
              </span>
              <span class="profile-copy">
                {channel.name}<small
                  >{channel.handle ??
                    account.email ??
                    (channel.brand ? 'Brand profile' : 'Personal profile')}</small
                >
              </span>
            </span>
            {#if channel.id === auth?.active?.id}<Check size={18} class="profile-check" />{/if}
          </button>
        {/each}
      {/each}
    </div>
  {/if}
  <p class="note">You’re connected. Continue to set up the rest of BitChord.</p>
{:else}
  <button class="sign-in" disabled={busy || youtube.current.state === 'checking'} onclick={signIn}>
    {opening
      ? 'Opening sign-in…'
      : auth?.browserSignedIn && !auth.connected
        ? 'Connect YouTube account'
        : 'Sign in to YouTube'}<ExternalLink size={16} />
  </button>
  <p class="note">
    Sign in in the window that opens. It closes automatically once your account is connected.
  </p>
  <button class="refresh" disabled={busy} onclick={() => refresh.mutate(undefined)}
    ><RefreshCw size={14} />{refresh.isPending
      ? 'Checking account…'
      : 'Already signed in? Check again'}</button
  >
{/if}
{#if problem || refresh.error || connect.error || select.error || auth?.problem}
  <p class="problem" role="alert">
    {problem || String(refresh.error ?? connect.error ?? select.error ?? auth?.problem)}
  </p>
{/if}

<style>
  .youtube-account {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 24px;
    background: var(--systemQuinary);
    border-radius: 16px;
  }
  .account-avatar {
    width: 56px;
    height: 56px;
    display: grid;
    place-items: center;
    flex: none;
    background: var(--systemQuinary);
    color: var(--systemSecondary);
    border-radius: 50%;
    overflow: hidden;
  }
  .account-avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .account-copy {
    flex: 1;
    min-width: 0;
  }
  h2 {
    margin: 0 0 6px;
    font-size: 17px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  p {
    margin: 0;
    font-size: 13px;
    line-height: 1.6;
    color: var(--systemSecondary);
  }
  .connected {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--systemSecondary);
  }
  .sign-in {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    width: 100%;
    margin-top: 20px;
    padding: 13px 20px;
    border-radius: 10px;
    background: var(--keyColor);
    color: white;
    font-size: 14px;
    font-weight: 600;
  }
  button {
    cursor: pointer;
    transition:
      background 180ms,
      transform 180ms;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  button:focus-visible {
    outline: 2px solid var(--keyColor);
    outline-offset: 4px;
  }
  button:active:not(:disabled) {
    transform: scale(0.985);
  }
  .sign-in:hover:not(:disabled) {
    background: var(--keyColor-rollover);
  }
  .note {
    margin-top: 16px;
  }
  .refresh {
    display: flex;
    align-items: center;
    gap: 7px;
    margin-top: 18px;
    padding: 5px 0;
    font-size: 12px;
    color: var(--systemSecondary);
  }
  .refresh:hover {
    color: var(--systemPrimary);
  }
  .profiles {
    margin-top: 22px;
  }
  h3 {
    font-size: 12px;
    font-weight: 600;
    margin-bottom: 10px;
    color: var(--systemSecondary);
  }
  .profile {
    display: flex;
    width: 100%;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    text-align: left;
    padding: 10px 14px;
    border-radius: 10px;
    margin-top: 4px;
    font-size: 14px;
  }
  .profile-main {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: 1;
    min-width: 0;
  }
  .profile-avatar {
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
    flex: none;
    border-radius: 50%;
    overflow: hidden;
    background: var(--systemQuaternary);
    color: var(--systemSecondary);
  }
  .profile-avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .profile-copy {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .profile:hover,
  .profile.selected {
    background: var(--systemQuinary);
  }
  small {
    display: block;
    color: var(--systemSecondary);
    font-size: 12px;
    margin-top: 3px;
  }
  .problem {
    margin-top: 16px;
    color: var(--systemRed, #d60017);
    overflow-wrap: anywhere;
  }
  @media (max-width: 520px) {
    .youtube-account {
      flex-wrap: wrap;
      padding: 18px;
    }
    .connected {
      margin-left: 72px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    button {
      transition: none;
    }
  }
</style>
