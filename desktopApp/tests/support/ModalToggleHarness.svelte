<script lang="ts">
  import Modal from '@/components/Modal.svelte';

  let {
    initialOpen = false,
    onClose,
    closeOnEscape = true,
    closeOnBackdropClick = true,
  }: {
    initialOpen?: boolean;
    onClose?: () => void;
    closeOnEscape?: boolean;
    closeOnBackdropClick?: boolean;
  } = $props();

  let open = $state(false);
  $effect.pre(() => {
    open = initialOpen;
  });

  export function setOpen(value: boolean) {
    open = value;
  }
</script>

{#if open}
  <Modal
    label="Test modal"
    {closeOnEscape}
    {closeOnBackdropClick}
    onClose={() => {
      onClose?.();
      open = false;
    }}
    class="test-modal-panel"
  >
    <p>Modal body</p>
    <button type="button" onclick={() => (open = false)}>Close</button>
  </Modal>
{/if}
