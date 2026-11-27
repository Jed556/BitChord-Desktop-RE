<script lang="ts">
  import { Check, Copy, Crown, LogOut, UserMinus, ChevronLeft } from 'lucide-svelte';
  import PageHeader from '@/components/PageHeader.svelte';
  import Avatar from '@/components/Avatar.svelte';
  import Toggle from '@/components/settings/Toggle.svelte';
  import Select from '@/components/Select.svelte';
  import { settingsUi } from './settingsStyles';
  import { route, navigate } from '@/routes';
  import { readableStore } from '@/lib/reactivity.svelte';
  import { useSignedIn } from '@/data/music/queries';
  import { useQuery, useMutation } from '@/lib/query';
  import { cleanCode, inviteUrl } from '@/party/invite';
  import {
    controlsLocked,
    createParty,
    DEFAULT_SERVER,
    joinParty,
    leaveParty,
    messageOf,
    party,
    partyServer,
    partySettings,
    previewParty,
    probePartyServer,
    savePartySettings,
    useParty,
  } from '@/party/listenTogether';
  import { usePlayer } from '@/state/player';
  const session = readableStore(useParty),
    player = readableStore(usePlayer),
    signedIn = useSignedIn();
  let code = $state(''),
    settings = $state(partySettings()),
    probing = $state(false),
    probeStatus = $state<{ online: boolean; message: string } | null>(null),
    copied = $state(false),
    error = $state('');
  const inviteCode = $derived($route.kind === 'invite' ? cleanCode($route.id) : null),
    server = $derived($route.query.get('server'));
  const preview = useQuery(() => ({
    queryKey: ['party', 'preview', inviteCode, server],
    queryFn: () => previewParty(inviteCode!, server),
    enabled: !!inviteCode && !$session.code,
    retry: false,
  }));
  const create = useMutation(() => ({
    mutationFn: () => createParty({ autoplayEnabled: usePlayer.getState().autoplay }),
  }));
  const join = useMutation(() => ({
    mutationFn: () => joinParty(inviteCode!, server),
    onSuccess: () => navigate('/settings/listen-together'),
  }));
  const primary =
      'flex-none rounded-pill bg-key-bg px-4 py-1.5 type-body-emphasized text-white disabled:opacity-45',
    lede = 'mx-4 mb-4 type-body-tall text-secondary',
    invite = 'flex flex-col items-center gap-2.5 rounded-[10px] bg-quinary px-4 py-7 text-center';
  const locked = $derived(controlsLocked($session)),
    host = $derived($session.you?.isHost === true);
  function update(change: Partial<typeof settings>) {
    savePartySettings(change);
    settings = partySettings();
    if ('customServer' in change) probeStatus = null;
  }
  async function testServer() {
    probing = true;
    probeStatus = null;
    try {
      const response = await probePartyServer(settings.customServer || undefined);
      probeStatus = { online: response.online, message: response.message };
    } catch (problem) {
      probeStatus = { online: false, message: messageOf(problem) };
    } finally {
      probing = false;
    }
  }
  async function run(work: () => Promise<unknown>) {
    try {
      await work();
    } catch (problem) {
      error = messageOf(problem);
    }
  }
  $effect(() => {
    if (!copied) return;
    const timer = setTimeout(() => (copied = false), 1500);
    return () => clearTimeout(timer);
  });
</script>

<div class={settingsUi.centered}>
  <a href="#/settings" class="mx-(--body-gutter) mt-6 inline-flex items-center gap-1 text-secondary"
    ><ChevronLeft size={16} />Settings</a
  ><PageHeader title="Listen Together" />
  <div class={settingsUi.body}>
    {#if $session.code}<div class={invite}>
        <p class="type-[700_40px/48px] tracking-[0.18em]">{$session.code}</p>
        <p class={settingsUi.footer}>
          {$session.connection === 'live'
            ? $session.clockSynced
              ? `In sync · ${$session.roundTripMs} ms round trip`
              : 'Measuring the clock…'
            : $session.connection === 'connecting'
              ? 'Reconnecting…'
              : 'Offline'}
        </p>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-pill bg-quaternary px-3.5 py-1.5 type-callout-emphasized"
          onclick={() =>
            run(async () => {
              const custom =
                partyServer() && partyServer() !== DEFAULT_SERVER ? partyServer() : null;
              await navigator.clipboard.writeText(inviteUrl($session.code!, custom));
              copied = true;
            })}
          >{#if copied}<Check size={15} />{:else}<Copy size={15} />{/if}{copied
            ? 'Copied'
            : 'Copy Invite Link'}</button
        >
      </div>
      <h2 class={settingsUi.sectionHeader}>
        Listening · {$session.members.length} of {$session.maxMembers}
      </h2>
      <section class={settingsUi.group}>
        {#each $session.members as member (member.memberId)}<div
            class="relative grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-[11px] type-title-3 hairline-[52px]"
          >
            <Avatar src={member.avatarUrl} name={member.displayName} /><span
              class={settingsUi.integrationName}
              >{member.displayName}{#if member.memberId === $session.you?.memberId}<span
                  class="text-secondary"
                >
                  (you)</span
                >{/if}</span
            ><span class={settingsUi.value}
              >{#if member.isHost}<Crown size={14} aria-label="Host" />{/if}<span
                class="size-2 rounded-full bg-quaternary data-on:bg-green"
                data-on={member.connected || undefined}
                title={member.connected ? 'Connected' : 'Reconnecting'}
              ></span>{#if host && member.memberId !== $session.you?.memberId}<button
                  type="button"
                  class={settingsUi.inlineButton}
                  aria-label={`Remove ${member.displayName}`}
                  title="Remove from the party"
                  onclick={() => party.kick(member.memberId)}><UserMinus size={13} /></button
                >{/if}</span
            >
          </div>{/each}
      </section>
      <h2 class={settingsUi.sectionHeader}>Party</h2>
      <section class={settingsUi.group}>
        <Toggle
          label="AutoPlay"
          detail="Keep the party going with similar music when the queue runs out."
          checked={$session.playback.autoplayEnabled}
          disabled={locked}
          onChange={(enabled) => party.setAutoplay(enabled)}
        />{#if host}<Toggle
            label="Only the host controls playback"
            checked={$session.hostOnlyControl}
            onChange={(enabled) => party.setHostOnlyControl(enabled)}
          />
          <div class={settingsUi.controlRow}>
            <span>Maximum members</span><Select
              label="Maximum members"
              value={$session.maxMembers}
              options={[2, 3, 4, 5].map((value) => ({ value, label: String(value) }))}
              onChange={(value) => party.setMaxMembers(value)}
            />
          </div>{/if}
      </section>
      <button
        type="button"
        class="mt-5 inline-flex items-center gap-2 rounded-pill bg-quaternary px-4 py-2 type-body-emphasized"
        onclick={() => run(() => leaveParty())}><LogOut size={16} />Leave party</button
      >
    {:else if inviteCode}<div class={invite}>
        <p class="type-[700_40px/48px] tracking-[0.18em]">{inviteCode}</p>
        {#if preview.isPending}<p class={settingsUi.footer}>
            Looking up the party…
          </p>{:else if preview.error}<p class="mx-4 mt-3 type-callout text-red">
            {messageOf(preview.error)}
          </p>{/if}{#if preview.data}<p class={lede}>
            {preview.data.hostName
              ? `${preview.data.hostName}’s party`
              : 'A Listen Together party'}{preview.data.memberCount
              ? ` · ${preview.data.memberCount} of ${preview.data.maxMembers} listening`
              : ''}
          </p>
          <div class="flex gap-1.5">
            {#each preview.data.members as member}<Avatar
                src={member.avatarUrl}
                name={member.displayName}
                size={36}
              />{/each}
          </div>{/if}<button
          type="button"
          class="mt-1.5 flex-none rounded-pill bg-key-bg px-7 py-2.5 type-title-3-emphasized text-white disabled:opacity-45"
          disabled={!signedIn.current || join.isPending || preview.data?.isFull || preview.isError}
          onclick={() => join.mutate()}
          >{preview.data?.isFull
            ? 'This party is full'
            : join.isPending
              ? 'Joining…'
              : 'Tap to Join'}</button
        >
      </div>
    {:else}<p class={lede}>
        Listen to the same music at the same moment with up to five devices. Anyone in the party can
        play, pause and skip.
      </p>
      {#if !signedIn.current}<p class={`${settingsUi.footer} mb-4`}>
          Listen Together uses your YouTube Music account for your name and picture in the party. <a
            href="#/settings/accounts"
            class="text-key">Sign in</a
          > to start or join a party.
        </p>{/if}
      <section class={settingsUi.group}>
        <div class={settingsUi.row}>
          <span class={settingsUi.rowText}
            ><span>Start a Party</span><span class={settingsUi.rowDetail}
              >Whatever you’re playing comes with you.</span
            ></span
          ><button
            type="button"
            class={primary}
            disabled={!signedIn.current || create.isPending}
            onclick={() => create.mutate()}>{create.isPending ? 'Starting…' : 'Start'}</button
          >
        </div>
        <form
          class={settingsUi.controlRow}
          onsubmit={(event) => {
            event.preventDefault();
            const cleaned = cleanCode(code);
            if (cleaned) navigate(`/invite/${cleaned}`);
          }}
        >
          <span>Join with a Code</span><span class="flex gap-2"
            ><input
              class="w-[110px] flex-none rounded-[8px] border-0 bg-quaternary px-2.5 py-[5px] text-center type-body tracking-[0.12em] text-primary uppercase"
              value={code}
              maxlength="7"
              placeholder="ABC123"
              aria-label="Party code"
              oninput={(event) => (code = event.currentTarget.value.toUpperCase())}
            /><button class={primary} type="submit" disabled={!cleanCode(code)}>Join</button></span
          >
        </form>
      </section>
      <h2 class={settingsUi.sectionHeader}>You</h2>
      <section class={settingsUi.group}>
        <label class={settingsUi.controlRow}
          ><span>Name in parties</span><input
            class={settingsUi.input}
            placeholder="Your YouTube name"
            value={settings.nickname}
            maxlength="80"
            oninput={(event) => update({ nickname: event.currentTarget.value })}
          /></label
        ><label class={settingsUi.controlRow}
          ><span>Party server</span><span class="flex items-center gap-2"
            ><input
              class={settingsUi.input}
              placeholder={DEFAULT_SERVER ? new URL(DEFAULT_SERVER).host : 'party.example.com'}
              value={settings.customServer}
              oninput={(event) => update({ customServer: event.currentTarget.value })}
            /><button
              type="button"
              class={settingsUi.inlineButton}
              disabled={probing || (!settings.customServer.trim() && !DEFAULT_SERVER)}
              onclick={testServer}>{probing ? 'Testing…' : 'Test'}</button
            ></span
          ></label
        >
      </section>
      {#if probeStatus}<p
          role="status"
          class={`${settingsUi.footer} ${probeStatus.online ? 'text-green' : 'text-red'}`}
        >
          {probeStatus.message}
        </p>{/if}
      <p class={settingsUi.footer}>
        Leave the server empty to use BitChord’s. Anyone joining your party uses the server it’s on.
      </p>{/if}
    {#if $session.error || error || create.error || join.error}<p
        class="mx-4 mt-3 type-callout text-red"
        role="alert"
      >
        {$session.error || error || messageOf(create.error ?? join.error)}
      </p>{/if}
  </div>
</div>
