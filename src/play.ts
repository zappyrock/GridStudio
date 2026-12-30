import { initThemeToggle } from './theme';
import {
  supabase,
  fetchCloudGameById,
  downloadAndMergeChunks,
  submitCloudReport,
} from './supabaseClient';
import { mountScratchProject, type ScratchSession } from './scratchPlayer';

initThemeToggle();

const iframe = document.getElementById('gameIframe') as HTMLIFrameElement;
const overlay = document.getElementById('statusOverlay') as HTMLDivElement;
const statusText = document.getElementById('statusText') as HTMLSpanElement;
const viewportFrame = document.getElementById('viewportFrame') as HTMLDivElement;

const titleEl = document.getElementById('gameTitle') as HTMLHeadingElement;
const creatorEl = document.getElementById('gameCreator') as HTMLElement;
const engineBadge = document.getElementById('engineBadge') as HTMLSpanElement;
const genreBadge = document.getElementById('genreBadge') as HTMLSpanElement;
const playsBadge = document.getElementById('playsBadge') as HTMLSpanElement;
const descriptionEl = document.getElementById('gameDescription') as HTMLParagraphElement;
const greenFlagBtn = document.getElementById('greenFlagBtn') as HTMLButtonElement | null;

// Report Modal Elements
const reportModal = document.getElementById('reportModal') as HTMLDialogElement;
const openReportBtn = document.getElementById('openReportBtn') as HTMLButtonElement;
const closeReportBtn = document.getElementById('closeReportBtn') as HTMLButtonElement;
const reportReason = document.getElementById('reportReason') as HTMLSelectElement;
const reportDetails = document.getElementById('reportDetails') as HTMLTextAreaElement;
const reportStatus = document.getElementById('reportStatus') as HTMLDivElement;
const submitReportBtn = document.getElementById('submitReportBtn') as HTMLButtonElement;

let scratchSession: ScratchSession | null = null;
let currentGameId: string | null = null;
let currentGameTitle: string = 'Unknown Game';

async function initTheater(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  currentGameId = params.get('id');

  if (!currentGameId) {
    statusText.textContent = 'No game selected. Return to the Storefront to pick a game.';
    return;
  }

  statusText.textContent = 'Fetching game details...';
  const game = await fetchCloudGameById(currentGameId);

  if (!game) {
    statusText.textContent = 'Game not found.';
    return;
  }

  currentGameTitle = game.title;
    // Broadcast "Now Playing" status to friends while tab is active
  const updatePresence = async (playing: boolean) => {
    const { data: authData } = await supabase.auth.getUser();
    if (!authData.user) return;
    await supabase
      .from('profiles')
      .update({
        current_game_id: playing ? game.id : null,
        current_game_title: playing ? game.title : null,
        last_seen_at: new Date().toISOString(),
      })
      .eq('id', authData.user.id);
  };

  updatePresence(true);
  const presenceTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible') updatePresence(true);
  }, 30000);

  window.addEventListener('beforeunload', () => {
    clearInterval(presenceTimer);
    updatePresence(false);
  });

  titleEl.textContent = game.title;
  creatorEl.textContent = game.creator;
  engineBadge.textContent = game.engine.toUpperCase();
  genreBadge.textContent = game.genre || 'Other';
  descriptionEl.textContent = game.description || 'No description provided.';

  const nextPlays = (game.plays || 0) + 1;
  playsBadge.textContent = `${nextPlays} ${nextPlays === 1 ? 'play' : 'plays'}`;

  const currentPlays = game.plays || 0;
  playsBadge.textContent = `${currentPlays} ${currentPlays === 1 ? 'play' : 'plays'}`;

  // Wait 10 seconds of active page time before counting a play
  setTimeout(async () => {
    if (document.visibilityState !== 'visible') return;

    const { data: authData } = await supabase.auth.getUser();
    let visitorKey = authData.user?.id;

    if (!visitorKey) {
      visitorKey = localStorage.getItem('gridstudio-visitor-id') || crypto.randomUUID();
      localStorage.setItem('gridstudio-visitor-id', visitorKey);
    }

    const { data: newCount } = await supabase.rpc('increment_plays', {
      target_game_id: game.id,
      p_visitor_key: visitorKey,
    });

    if (typeof newCount === 'number') {
      playsBadge.textContent = `${newCount} ${newCount === 1 ? 'play' : 'plays'}`;
    }
  }, 10000);


  if (game.hosting_mode === 'external' && game.external_url) {
    iframe.src = game.external_url;
    overlay.style.display = 'none';
    return;
  }

  if (game.chunk_paths && game.chunk_paths.length > 0) {
    try {
      statusText.textContent = 'Downloading build (0%)...';
      const mergedBlob = await downloadAndMergeChunks(
        game.chunk_paths,
        game.file_mime_type,
        (pct) => {
          statusText.textContent = `Downloading build (${pct}%)...`;
        }
      );

      if (game.engine === 'scratch') {
        iframe.style.display = 'none';
        if (greenFlagBtn) greenFlagBtn.style.display = 'inline-block';

        const buffer = await mergedBlob.arrayBuffer();
        scratchSession = await mountScratchProject(viewportFrame, buffer);
        overlay.style.display = 'none';
      } else {
        const htmlText = await mergedBlob.text();
        iframe.srcdoc = htmlText;
        overlay.style.display = 'none';
      }
    } catch (err) {
      statusText.textContent = `Error loading build: ${(err as Error).message}`;
    }
    return;
  }

  statusText.textContent = 'Build file is missing.';
}

greenFlagBtn?.addEventListener('click', () => {
  scratchSession?.greenFlag();
});

document.getElementById('reloadBtn')?.addEventListener('click', () => {
  if (scratchSession) {
    scratchSession.greenFlag();
  } else if (iframe.srcdoc) {
    const current = iframe.srcdoc;
    iframe.srcdoc = '';
    iframe.srcdoc = current;
  } else if (iframe.src) {
    const current = iframe.src;
    iframe.src = '';
    iframe.src = current;
  }
});

document.getElementById('fullscreenBtn')?.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    viewportFrame.requestFullscreen();
  } else {
    document.exitFullscreen();
  }
});

openReportBtn.addEventListener('click', () => {
  reportStatus.style.display = 'none';
  reportModal.showModal();
});

closeReportBtn.addEventListener('click', () => reportModal.close());

submitReportBtn.addEventListener('click', async () => {
  if (!currentGameId) return;
  submitReportBtn.disabled = true;

  try {
    const { data: authData } = await supabase.auth.getUser();
    const reporterId = authData.user?.id;
    let reporterUsername: string | undefined;

    if (reporterId) {
      const { data: prof } = await supabase
        .from('profiles')
        .select('username')
        .eq('id', reporterId)
        .single();
      reporterUsername = prof?.username;
    }

    await submitCloudReport(
      currentGameId,
      currentGameTitle,
      reportReason.value,
      reportDetails.value.trim(),
      reporterId,
      reporterUsername
    );

    reportStatus.textContent = 'Report sent to Grid Studio moderators. Thank you!';
    reportStatus.style.display = 'block';
    reportDetails.value = '';
    setTimeout(() => reportModal.close(), 1100);
  } catch (err) {
    alert(`Could not send report: ${(err as Error).message}`);
  } finally {
    submitReportBtn.disabled = false;
  }
});

initTheater();
