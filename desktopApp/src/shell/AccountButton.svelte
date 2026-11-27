<script lang="ts">
  import ArrowUpRight from 'lucide-svelte/icons/arrow-up-right';
  import ChevronsUpDown from 'lucide-svelte/icons/chevrons-up-down';
  import { useYtAuth, useSelectChannel, useSetConnected } from '@/extension/useYtAuth';
  import { desktop, invoke } from '@/desktop/api';
  import Avatar from '@/components/Avatar.svelte';
  import Menu from '@/components/Menu.svelte';
  import MenuItem from '@/components/MenuItem.svelte';
  const status = useYtAuth(),
    select = useSelectChannel(),
    connect = useSetConnected();
  let anchor = $state<HTMLElement | null>(null),
    problem = $state(''),
    signingIn = $state(false);
  const auth = $derived(status.current.state === 'ready' ? status.current.auth : null);
  const active = $derived(auth?.active);
  const multiple = $derived(
    (auth?.accounts.flatMap((account) => account.channels).length ?? 0) > 1,
  );
  const pill =
    'inline-flex items-center justify-center min-w-0 max-w-full truncate rounded-[16px] bg-key px-3 py-1 type-[600_13px/18px] text-white hover:brightness-[1.08] disabled:opacity-60';
  const close = () => (anchor = null);
  async function signIn(addAccount = false) {
    close();
    problem = '';
    const url = `https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&${addAccount ? 'prompt=select_account' : 'passive=true'}&continue=https%3A%2F%2Fmusic.youtube.com%2F`;
    if (!desktop) {
      window.open(url, '_blank', 'noreferrer');
      return;
    }
    signingIn = true;
    try {
      if (addAccount) await invoke('desktop_open_url', { url });
      else await invoke('desktop_sign_in', { provider: 'youtube' });
    } catch (error) {
      problem = String(error);
    } finally {
      signingIn = false;
    }
  }
</script>

{#if !auth || !auth.browserSignedIn}<button
    type="button"
    class={pill}
    title={problem || 'Sign in to YouTube Music'}
    disabled={signingIn || status.current.state === 'checking'}
    onclick={() => signIn()}>{signingIn ? 'Signing in…' : 'Sign In'}</button
  >
{:else if !auth.connected}<button
    type="button"
    class={pill}
    title="Connect YouTube Music"
    disabled={connect.isPending}
    onclick={() => connect.mutate(true)}>Connect</button
  >
{:else if !active}<button
    type="button"
    class={pill}
    title={problem || auth.problem || 'Retry YouTube Sign-In'}
    disabled={signingIn}
    onclick={() => signIn()}>{signingIn ? 'Signing in…' : 'Retry Sign-In'}</button
  >
{:else}<button
    type="button"
    class="flex w-full min-w-0 items-center gap-2 rounded-nav px-1.5 py-1 text-start type-body-reduced text-primary hover:bg-quinary aria-expanded:bg-quinary"
    aria-haspopup="menu"
    aria-expanded={anchor !== null}
    title={`Signed in as ${active.name}`}
    onclick={(event) => (anchor = anchor ? null : event.currentTarget)}
    ><Avatar src={active.avatarUrl} name={active.name} size={24} /><span
      class="min-w-0 flex-1 truncate"
      >{active.name.trim().length > 10 ? 'Account' : active.name}</span
    >{#if multiple}<ChevronsUpDown
        size={14}
        strokeWidth={2}
        class="flex-none text-secondary"
      />{/if}</button
  >
  {#if anchor}<Menu {anchor} placement="above-start" onClose={close} label="Account">
      {#each auth.accounts as account (account.authUser)}<div
          role="group"
          aria-label={account.email ?? account.name}
        >
          <div class="px-2 pt-1.5 pb-1 type-subhead-emphasized text-secondary">
            {account.email ?? account.name}
          </div>
          {#each account.channels as channel (channel.id)}<MenuItem
              checked={channel.id === active.id}
              onSelect={() => {
                close();
                if (channel.id !== active.id) select.mutate(channel.id);
              }}
              >{#snippet icon()}<Avatar
                  src={channel.avatarUrl}
                  name={channel.name}
                  size={20}
                />{/snippet}{#snippet trailing()}{channel.brand
                  ? 'Brand'
                  : ''}{/snippet}{channel.name}</MenuItem
            >{/each}
        </div>{/each}
      <div class="mx-2 my-[5px] border-t-[0.5px] border-t-vibrant-divider" role="separator"></div>
      <MenuItem onSelect={() => signIn(true)}
        >{#snippet trailing()}<ArrowUpRight size={13} />{/snippet}Add Account</MenuItem
      >
      <MenuItem
        destructive
        onSelect={() => {
          close();
          connect.mutate(false);
        }}>Disconnect from BitChord</MenuItem
      >
    </Menu>{/if}
{/if}
{#if problem || select.error || connect.error}<p class="mt-1 type-callout text-key" role="alert">
    {problem || String(select.error ?? connect.error)}
  </p>{/if}
