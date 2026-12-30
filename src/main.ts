import type { User } from '@supabase/supabase-js';
import { initThemeToggle } from './theme';
import { scanGameFile, type ScanResult } from './scanner';
import {
  supabase,
  uploadFileInChunks,
  fetchAllCloudGames,
  deleteCloudGame,
  fetchCloudProfile,
  fetchAllProfilesMap,
  upsertCloudProfile,
  fetchOpenReports,
  dismissCloudReport,
  fetchPendingVerifications,
  setCreatorVerification,
  takeDownSlopGame,
  moderateUserAccount,
  findProfileByUsername,
  reinstateUserAccount,
  fetchMyFriendships,
  sendFriendRequest,
  acceptFriendRequest,
  removeFriendship,
  type CloudGameEntry,
  type CloudProfile,
  type CloudReport,
  type FriendshipRow,
} from './supabaseClient';
import { rankGamesByFairDiscovery } from './algorithm';
import {
  loadUserProfile,
  saveUserProfile,
  compressAvatarImage,
  compressThumbnailImage,
  type UserProfile,
} from './profile';
import type { EngineType, GenreType, HostingMode } from './types';

initThemeToggle();

// --- START SCREEN & BOOT ANIMATION ---
const startScreen = document.getElementById('startScreen') as HTMLDivElement | null;
const musicToggleBtn = document.getElementById('musicToggleBtn') as HTMLButtonElement | null;

let soundEnabled = localStorage.getItem('gridstudio-sound') !== 'off';
if (musicToggleBtn) {
  musicToggleBtn.textContent = soundEnabled ? '♪' : '🔇';
}

function playStartChime(): void {
  if (!soundEnabled) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 1046.5];

    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;

      const startTime = ctx.currentTime + i * 0.07;
      gain.gain.setValueAtTime(0.12, startTime);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.25);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startTime);
      osc.stop(startTime + 0.25);
    });
  } catch {
    // Ignore if browser blocks audio
  }
}

let isStarting = false;

function dismissStartScreen(): void {
  if (!startScreen || startScreen.style.display === 'none' || isStarting) return;
  isStarting = true;
  sessionStorage.setItem('gridstudio-started', '1');
  playStartChime();

  const logo = document.getElementById('startGridLogo') as HTMLElement | null;

  let offsetX = 0;
  let offsetY = 0;
  if (logo) {
    const rect = logo.getBoundingClientRect();
    const logoCenterX = rect.left + rect.width / 2;
    const logoCenterY = rect.top + rect.height / 2;
    offsetX = window.innerWidth / 2 - logoCenterX;
    offsetY = window.innerHeight / 2 - logoCenterY;
  }

  startScreen.classList.add('is-starting');

  const SLIDE_DURATION = 650;
  const ACCEL_DURATION = 2500;
  const FADE_DURATION = 1300;
  const MAX_SPEED = 540;

  let startTime: number | null = null;
  let lastTime: number | null = null;
  let angle = 0;
  let flashTriggered = false;

  function animateBoot(now: number): void {
    if (!startTime) startTime = now;
    if (!lastTime) lastTime = now;

    const elapsed = now - startTime;
    const dt = (now - lastTime) / 1000;
    lastTime = now;

    const slideT = Math.min(elapsed / SLIDE_DURATION, 1);
    const easeOut = 1 - Math.pow(1 - slideT, 3);
    const currentX = offsetX * easeOut;
    const currentY = offsetY * easeOut;

    const spinT = Math.min(elapsed / ACCEL_DURATION, 1);
    const currentSpeed = MAX_SPEED * (spinT * spinT * spinT);
    angle += currentSpeed * dt;

    const scale = 1 + 0.8 * Math.min(elapsed / (ACCEL_DURATION + FADE_DURATION), 1);

    if (logo) {
      logo.style.transform = `translate(${currentX.toFixed(1)}px, ${currentY.toFixed(1)}px) scale(${scale.toFixed(3)}) rotate(${angle.toFixed(1)}deg)`;
    }

    if (elapsed >= ACCEL_DURATION && !flashTriggered) {
      flashTriggered = true;
      startScreen?.classList.add('is-flashing');
    }

    if (elapsed < ACCEL_DURATION + FADE_DURATION) {
      requestAnimationFrame(animateBoot);
    } else if (startScreen) {
      startScreen.style.display = 'none';
    }
  }

  requestAnimationFrame(animateBoot);
}

if (sessionStorage.getItem('gridstudio-started') === '1' && startScreen) {
  startScreen.style.display = 'none';
} else {
  window.addEventListener('keydown', dismissStartScreen, { once: true });
  startScreen?.addEventListener('click', dismissStartScreen, { once: true });
}

musicToggleBtn?.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  musicToggleBtn.textContent = soundEnabled ? '♪' : '🔇';
  localStorage.setItem('gridstudio-sound', soundEnabled ? 'on' : 'off');
  if (soundEnabled) playStartChime();
});
// --- AUTH, ADMIN & PROFILE STATE ---
let currentUser: User | null = null;
let isAdmin = false;
let authMode: 'login' | 'signup' = 'login';
let currentProfile: UserProfile = loadUserProfile();
let pendingAvatarImage: string | undefined = currentProfile.avatarImageUrl;
let pendingAvatarColor: string = currentProfile.avatarColor;

const BLOCKED_WORDS = ['admin', 'moderator', 'staff', 'shit', 'ass', 'fuck']; // Add any blocked words here
const PROFANITY_WORDS = ['shit', 'ass', 'fuck']; // Words blocked in game titles & descriptions

function isTextClean(text: string, checkStaffWords = false): boolean {
  const lower = text.toLowerCase();
  if (lower === 'zappyrock') return true;
  const list = checkStaffWords ? BLOCKED_WORDS : PROFANITY_WORDS;
  return !list.some((word) => lower.includes(word));
}

function isUsernameAllowed(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === 'zappyrock') return true;
  return !BLOCKED_WORDS.some((word) => lower.includes(word));
}

const openAuthBtn = document.getElementById('openAuthBtn') as HTMLButtonElement;
const logoutBtn = document.getElementById('logoutBtn') as HTMLButtonElement;
const authModal = document.getElementById('authModal') as HTMLDialogElement;
const closeAuthModalBtn = document.getElementById('closeAuthModalBtn') as HTMLButtonElement;
const authModalTitle = document.getElementById('authModalTitle') as HTMLHeadingElement;

const authModalBody = authModal.querySelector('.modal-body') as HTMLDivElement;
authModalBody.innerHTML = '';

const authModeTabsWrap = document.createElement('div');
authModeTabsWrap.className = 'mode-tabs';

const loginTabBtn = document.createElement('button');
loginTabBtn.type = 'button';
loginTabBtn.className = 'mode-tab active';
loginTabBtn.dataset.authMode = 'login';
loginTabBtn.textContent = 'Log In';

const signupTabBtn = document.createElement('button');
signupTabBtn.type = 'button';
signupTabBtn.className = 'mode-tab';
signupTabBtn.dataset.authMode = 'signup';
signupTabBtn.textContent = 'Sign Up';

authModeTabsWrap.append(loginTabBtn, signupTabBtn);

const signupUsernameField = document.createElement('div');
signupUsernameField.style.display = 'none';
const userLabel = document.createElement('label');
userLabel.className = 'field-label';
userLabel.textContent = 'Username';
const authUsername = document.createElement('input');
authUsername.type = 'text';
authUsername.className = 'text-input';
authUsername.maxLength = 24;
authUsername.placeholder = 'Choose a unique username';
signupUsernameField.append(userLabel, authUsername);

const emailWrap = document.createElement('div');
const emailLabel = document.createElement('label');
emailLabel.className = 'field-label';
emailLabel.textContent = 'Email';
const authEmail = document.createElement('input');
authEmail.type = 'email';
authEmail.className = 'text-input';
authEmail.placeholder = 'you@example.com';
emailWrap.append(emailLabel, authEmail);

const passWrap = document.createElement('div');
const passLabel = document.createElement('label');
passLabel.className = 'field-label';
passLabel.textContent = 'Password';
const authPassword = document.createElement('input');
authPassword.type = 'password';
authPassword.className = 'text-input';
authPassword.placeholder = 'At least 6 characters';
passWrap.append(passLabel, authPassword);

const authErrorBanner = document.createElement('div');
authErrorBanner.className = 'scan-banner scan-error';
authErrorBanner.style.display = 'none';

const authFooter = document.createElement('div');
authFooter.className = 'modal-footer';
const authSubmitBtn = document.createElement('button');
authSubmitBtn.type = 'button';
authSubmitBtn.className = 'btn btn-primary';
authSubmitBtn.textContent = 'Log In';
authFooter.appendChild(authSubmitBtn);

authModalBody.append(
  authModeTabsWrap,
  signupUsernameField,
  emailWrap,
  passWrap,
  authErrorBanner,
  authFooter
);

const authTabs = [loginTabBtn, signupTabBtn];

authTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    authTabs.forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    authMode = tab.dataset.authMode as 'login' | 'signup';
    signupUsernameField.style.display = authMode === 'signup' ? 'block' : 'none';
    authModalTitle.textContent =
      authMode === 'signup' ? 'Create Grid Studio Account' : 'Log In to Grid Studio';
    authSubmitBtn.textContent = authMode === 'signup' ? 'Create Account' : 'Log In';
    authErrorBanner.style.display = 'none';
  });
});

openAuthBtn.addEventListener('click', () => {
  if (currentUser) {
    document.querySelector<HTMLButtonElement>('.nav-tab[data-view="me"]')?.click();
  } else {
    authErrorBanner.style.display = 'none';
    authModal.showModal();
  }
});

closeAuthModalBtn.addEventListener('click', () => authModal.close());

authSubmitBtn.addEventListener('click', async () => {
  const email = authEmail.value.trim();
  const password = authPassword.value;
  authErrorBanner.style.display = 'none';
  authSubmitBtn.disabled = true;

  try {
    if (authMode === 'signup') {
      const desiredUsername = authUsername.value.trim().replace(/^@+/, '');
      if (!desiredUsername) throw new Error('Please choose a username.');
      if (!isUsernameAllowed(desiredUsername)) {
        throw new Error('That username is not allowed. Please choose another.');
      }

      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) throw error;

      if (data.user) {
        await upsertCloudProfile({
          id: data.user.id,
          username: desiredUsername,
          bio: 'Building games and tools on Grid Studio.',
          avatar_color: '#9333ea',
          avatar_emoji: desiredUsername.slice(0, 2).toUpperCase(),
          banner_style: 'grid',
          role: 'user',
        });
      }
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }

    authEmail.value = '';
    authPassword.value = '';
    authUsername.value = '';
    authModal.close();
  } catch (err) {
    authErrorBanner.textContent = (err as Error).message;
    authErrorBanner.style.display = 'block';
  } finally {
    authSubmitBtn.disabled = false;
  }
});

logoutBtn.addEventListener('click', async () => {
  await supabase.auth.signOut();
});
// --- PROFILE CUSTOMIZATION (ME TAB) ---
const profileBanner = document.getElementById('profileBanner') as HTMLDivElement;
const profileAvatar = document.getElementById('profileAvatar') as HTMLDivElement;
const profileDisplayName = document.getElementById('profileDisplayName') as HTMLHeadingElement;
const profileBioText = document.getElementById('profileBioText') as HTMLParagraphElement;

const editProfileModal = document.getElementById('editProfileModal') as HTMLDialogElement;
const openEditProfileBtn = document.getElementById('openEditProfileBtn') as HTMLButtonElement;
const closeProfileModalBtn = document.getElementById('closeProfileModalBtn') as HTMLButtonElement;
const saveProfileBtn = document.getElementById('saveProfileBtn') as HTMLButtonElement;

const editUsername = document.getElementById('editUsername') as HTMLInputElement;
const editBio = document.getElementById('editBio') as HTMLTextAreaElement;
const editBannerStyle = document.getElementById('editBannerStyle') as HTMLSelectElement;
const editEmoji = document.getElementById('editEmoji') as HTMLInputElement;
const editAvatarFile = document.getElementById('editAvatarFile') as HTMLInputElement;
const clearAvatarImgBtn = document.getElementById('clearAvatarImgBtn') as HTMLButtonElement;
const swatches = document.querySelectorAll<HTMLButtonElement>('.swatch');

function renderProfile(): void {
  profileDisplayName.textContent = `@${currentProfile.username}`;
  profileBioText.textContent = currentProfile.bio;
  profileBanner.className = `profile-banner banner-${currentProfile.bannerStyle}`;

  if (currentProfile.avatarImageUrl) {
    profileAvatar.style.backgroundImage = `url(${currentProfile.avatarImageUrl})`;
    profileAvatar.style.backgroundSize = 'cover';
    profileAvatar.style.backgroundPosition = 'center';
    profileAvatar.textContent = '';
  } else {
    profileAvatar.style.backgroundImage = 'none';
    profileAvatar.style.backgroundColor = currentProfile.avatarColor;
    profileAvatar.textContent = currentProfile.avatarEmoji || 'GS';
  }
}

openEditProfileBtn.addEventListener('click', () => {
  if (!currentUser) {
    authModal.showModal();
    return;
  }

  editUsername.value = currentProfile.username;
  editBio.value = currentProfile.bio;
  editBannerStyle.value = currentProfile.bannerStyle;
  editEmoji.value = currentProfile.avatarEmoji;
  pendingAvatarImage = currentProfile.avatarImageUrl;
  pendingAvatarColor = currentProfile.avatarColor;

  swatches.forEach((s) => {
    s.classList.toggle('active', s.dataset.color === pendingAvatarColor);
  });

  editProfileModal.showModal();
});

closeProfileModalBtn.addEventListener('click', () => editProfileModal.close());

swatches.forEach((swatch) => {
  swatch.addEventListener('click', () => {
    swatches.forEach((s) => s.classList.remove('active'));
    swatch.classList.add('active');
    pendingAvatarColor = swatch.dataset.color || '#9333ea';
    pendingAvatarImage = undefined;
  });
});

editAvatarFile.addEventListener('change', async () => {
  const file = editAvatarFile.files?.[0];
  if (!file) return;
  try {
    pendingAvatarImage = await compressAvatarImage(file);
  } catch {
    alert('Could not process that image file.');
  }
});

clearAvatarImgBtn.addEventListener('click', () => {
  pendingAvatarImage = undefined;
  editAvatarFile.value = '';
});

saveProfileBtn.addEventListener('click', async () => {
  const cleanName = editUsername.value.trim().replace(/^@+/, '') || 'GridFounder';
  if (!isUsernameAllowed(cleanName)) {
    alert('That username is not allowed. Please choose another.');
    return;
  }

  currentProfile = {
    username: cleanName,
    bio: editBio.value.trim() || 'Building games and tools on Grid Studio.',
    avatarColor: pendingAvatarColor,
    avatarEmoji: editEmoji.value.trim() || cleanName.slice(0, 2).toUpperCase(),
    avatarImageUrl: pendingAvatarImage,
    bannerStyle: editBannerStyle.value as UserProfile['bannerStyle'],
  };

  saveUserProfile(currentProfile);
  renderProfile();

  if (currentUser) {
    try {
      await upsertCloudProfile({
        id: currentUser.id,
        username: currentProfile.username,
        bio: currentProfile.bio,
        avatar_color: currentProfile.avatarColor,
        avatar_emoji: currentProfile.avatarEmoji,
        avatar_image_url: currentProfile.avatarImageUrl,
        banner_style: currentProfile.bannerStyle,
        role: isAdmin ? 'admin' : 'user',
      });
      openAuthBtn.textContent = `@${currentProfile.username}`;
    } catch (err) {
      alert(`Could not save profile to cloud: ${(err as Error).message}`);
    }
  }

  editProfileModal.close();
});

renderProfile();

// --- STOREFRONT & NAVIGATION ELEMENTS ---
const navTabs = document.querySelectorAll<HTMLButtonElement>('.nav-tab');
const homeHero = document.getElementById('homeHero') as HTMLElement;
const homeFriendsBar = document.getElementById('homeFriendsBar') as HTMLElement | null;
const homeFriendsRow = document.getElementById('homeFriendsRow') as HTMLDivElement | null;
const jumpToFriendsBtn = document.getElementById('jumpToFriendsBtn') as HTMLButtonElement | null;
const gamesSection = document.getElementById('gamesSection') as HTMLElement;
const gamesHeading = document.getElementById('gamesHeading') as HTMLHeadingElement;
const meSection = document.getElementById('meSection') as HTMLElement;

const gameGrid = document.getElementById('gameGrid') as HTMLDivElement;
const myGamesGrid = document.getElementById('myGamesGrid') as HTMLDivElement;
const myBuildsCount = document.getElementById('myBuildsCount') as HTMLSpanElement;

const modal = document.getElementById('uploadModal') as HTMLDialogElement;
const openUploadBtn = document.getElementById('openUploadBtn') as HTMLButtonElement;
const closeModalBtn = document.getElementById('closeModalBtn') as HTMLButtonElement;

const modeTabs = document.querySelectorAll<HTMLButtonElement>('.mode-tab');
const chunkedFields = document.getElementById('chunkedFields') as HTMLDivElement;
const externalFields = document.getElementById('externalFields') as HTMLDivElement;

const inputTitle = document.getElementById('inputTitle') as HTMLInputElement;
const inputGenre = document.getElementById('inputGenre') as HTMLSelectElement;
const inputSubGenre = document.getElementById('inputSubGenre') as HTMLInputElement;
const inputDescription = document.getElementById('inputDescription') as HTMLTextAreaElement;
const inputThumb = document.getElementById('inputThumb') as HTMLInputElement;
const thumbPreview = document.getElementById('thumbPreview') as HTMLImageElement;
const inputFile = document.getElementById('inputFile') as HTMLInputElement;
const inputUrl = document.getElementById('inputUrl') as HTMLInputElement;
const inputEngine = document.getElementById('inputEngine') as HTMLSelectElement;

const scanBanner = document.getElementById('scanBanner') as HTMLDivElement;
const publishBtn = document.getElementById('publishBtn') as HTMLButtonElement;

const gameSearchInput = document.getElementById('gameSearchInput') as HTMLInputElement;
const gameSortSelect = document.getElementById('gameSortSelect') as HTMLSelectElement;

let currentMode: HostingMode = 'chunked';
let lastScan: ScanResult | null = null;
let selectedEngineFilter: string = 'all';
let searchQuery: string = '';
let sortOrder: 'discovery' | 'newest' | 'popular' | 'az' = 'discovery';
let pendingThumbnailUrl: string | undefined = undefined;
let cachedCloudGames: CloudGameEntry[] = [];
let cachedProfilesMap: Map<string, CloudProfile> = new Map();
const ENGINE_LABELS: Record<EngineType, string> = {
  simply: 'Simply Studio',
  scratch: 'Scratch',
  penguinmod: 'PenguinMod',
  html: 'HTML5',
};

function buildEmptyBox(headingText: string, bodyText: string): HTMLDivElement {
  const box = document.createElement('div');
  box.className = 'empty-state';
  const h2 = document.createElement('h2');
  h2.textContent = headingText;
  const p = document.createElement('p');
  p.textContent = bodyText;
  box.append(h2, p);
  return box;
}

function createGameCard(game: CloudGameEntry, showDelete: boolean): HTMLElement {
  const card = document.createElement('article');
  card.className = 'game-card';

  const thumbWrap = document.createElement('div');
  thumbWrap.className = 'thumb-wrap';

  const engineBadge = document.createElement('span');
  engineBadge.className = 'engine-badge';
  engineBadge.textContent = ENGINE_LABELS[game.engine];
  thumbWrap.appendChild(engineBadge);

  if (game.thumbnail_url) {
    const img = document.createElement('img');
    img.src = game.thumbnail_url;
    img.alt = game.title;
    img.className = 'thumb-img';
    thumbWrap.appendChild(img);
  } else {
    const placeholder = document.createElement('div');
    placeholder.className = 'thumb-placeholder';
    placeholder.setAttribute('aria-label', 'No cover art');

    const svgNS = 'http://w3.org';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'placeholder-svg');
    svg.setAttribute('viewBox', '0 0 160 90');
    svg.setAttribute('fill', 'none');

    const sun = document.createElementNS(svgNS, 'circle');
    sun.setAttribute('cx', '116');
    sun.setAttribute('cy', '26');
    sun.setAttribute('r', '10');
    sun.setAttribute('fill', 'currentColor');
    sun.setAttribute('opacity', '0.65');

    const backMtn = document.createElementNS(svgNS, 'path');
    backMtn.setAttribute('d', 'M18 74L54 34L84 66L104 44L142 74H18Z');
    backMtn.setAttribute('fill', 'currentColor');
    backMtn.setAttribute('opacity', '0.35');

    const frontMtn = document.createElementNS(svgNS, 'path');
    frontMtn.setAttribute('d', 'M18 74L54 34L90 74H18Z');
    frontMtn.setAttribute('fill', 'currentColor');
    frontMtn.setAttribute('opacity', '0.55');

    svg.append(sun, backMtn, frontMtn);
    placeholder.appendChild(svg);
    thumbWrap.appendChild(placeholder);
  }

  const cardBody = document.createElement('div');
  cardBody.className = 'card-body';

  const cardInfo = document.createElement('div');
  cardInfo.className = 'card-info';

  const titleEl = document.createElement('h3');
  const creatorEl = document.createElement('p');
  creatorEl.className = 'creator';

  const plays = game.plays || 0;
  if (game.status === 'inactive') {
    titleEl.textContent = `${game.title} [REMOVED FOR QUALITY]`;
    creatorEl.textContent =
      game.mod_note || 'Taken down for low effort / quality standards. Your account is still in good standing.';
  } else {
    titleEl.textContent = game.title;
    creatorEl.textContent = `${game.creator} • ${game.genre || 'Other'} • ${plays} ${plays === 1 ? 'play' : 'plays'}`;
  }

  cardInfo.append(titleEl, creatorEl);

  const cardActions = document.createElement('div');
  cardActions.className = 'card-actions';

  if (showDelete && currentUser && (game.owner_id === currentUser.id || isAdmin)) {
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn btn-neutral btn-sm delete-btn';
    deleteBtn.textContent = 'Remove';
    deleteBtn.addEventListener('click', async () => {
      await deleteCloudGame(game);
      await renderAllGrids();
    });
    cardActions.appendChild(deleteBtn);
  }

  if (game.status === 'active') {
    const playLink = document.createElement('a');
    playLink.href = `/play.html?id=${encodeURIComponent(game.id)}`;
    playLink.className = 'btn btn-primary btn-sm';
    playLink.textContent = 'Play';
    cardActions.appendChild(playLink);
  }

  cardBody.append(cardInfo, cardActions);
  card.append(thumbWrap, cardBody);

  return card;
}

function applyStorefrontFilters(): void {
  const query = searchQuery.toLowerCase();

  let filtered = cachedCloudGames.filter((g) => {
    if (g.status !== 'active') return false;
    const matchesEngine =
      selectedEngineFilter === 'all' || g.engine === selectedEngineFilter;
    const matchesSearch =
      !query ||
      g.title.toLowerCase().includes(query) ||
      g.creator.toLowerCase().includes(query) ||
      (g.genre && g.genre.toLowerCase().includes(query)) ||
      (g.sub_genre && g.sub_genre.toLowerCase().includes(query));

    return matchesEngine && matchesSearch;
  });

  if (sortOrder === 'discovery') {
    filtered = rankGamesByFairDiscovery(filtered, cachedProfilesMap);
  } else if (sortOrder === 'popular') {
    filtered.sort((a, b) => (b.plays || 0) - (a.plays || 0));
  } else if (sortOrder === 'az') {
    filtered.sort((a, b) => a.title.localeCompare(b.title));
  } else {
    filtered.sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }

  gameGrid.innerHTML = '';
  if (filtered.length === 0) {
    gameGrid.appendChild(
      buildEmptyBox(
        'No Matching Games',
        query
          ? `No games matched "${searchQuery}". Try another keyword or engine filter.`
          : 'Click + Upload in the top bar to publish a build to Grid Studio.'
      )
    );
  } else {
    filtered.forEach((game) => gameGrid.appendChild(createGameCard(game, isAdmin)));
  }
}

async function renderAllGrids(): Promise<void> {
  const [games, profiles] = await Promise.all([
    fetchAllCloudGames(),
    fetchAllProfilesMap(),
  ]);
  cachedCloudGames = games;
  cachedProfilesMap = profiles;
  applyStorefrontFilters();

  const myGames = currentUser
    ? cachedCloudGames.filter((g) => g.owner_id === currentUser?.id)
    : [];

  myBuildsCount.textContent = String(myGames.length);
  myGamesGrid.innerHTML = '';
  if (!currentUser) {
    myGamesGrid.appendChild(
      buildEmptyBox(
        'Log In to View Your Builds',
        'Create an account or log in to publish and manage your games.'
      )
    );
  } else if (myGames.length === 0) {
    myGamesGrid.appendChild(
      buildEmptyBox(
        'No Builds Uploaded',
        `Games you publish as @${currentProfile.username} will appear here.`
      )
    );
  } else {
    myGames.forEach((game) => myGamesGrid.appendChild(createGameCard(game, true)));
  }
}
// --- FRIENDS & LIVE ACTIVITY ---
const friendsCount = document.getElementById('friendsCount') as HTMLSpanElement | null;
const friendsList = document.getElementById('friendsList') as HTMLDivElement | null;
const addFriendInput = document.getElementById('addFriendInput') as HTMLInputElement | null;
const sendFriendReqBtn = document.getElementById('sendFriendReqBtn') as HTMLButtonElement | null;

function createFriendAvatarBadge(prof?: CloudProfile): HTMLDivElement {
  const badge = document.createElement('div');
  badge.className = 'friend-avatar-sm';

  if (prof?.avatar_image_url) {
    badge.style.backgroundImage = `url(${prof.avatar_image_url})`;
  } else {
    badge.style.backgroundColor = prof?.avatar_color || '#9333ea';
    badge.textContent = prof?.avatar_emoji || (prof?.username ? prof.username.slice(0, 2).toUpperCase() : 'GS');
  }
  return badge;
}

async function renderFriendsSection(): Promise<void> {
  if (!friendsList || !friendsCount) return;
  friendsList.innerHTML = '';
  if (homeFriendsRow) homeFriendsRow.innerHTML = '';

  if (!currentUser) {
    friendsCount.textContent = '0';
    if (homeFriendsBar) homeFriendsBar.style.display = 'none';
    friendsList.appendChild(
      buildEmptyBox('Log In for Friends', 'Log in to add friends and see what they are playing.')
    );
    return;
  }

  try {
    const rows: FriendshipRow[] = await fetchMyFriendships(currentUser.id);
    const accepted = rows.filter((r) => r.status === 'accepted');
    friendsCount.textContent = String(accepted.length);

    if (homeFriendsBar) {
      const isHomeActive =
        document.querySelector<HTMLButtonElement>('.nav-tab.active')?.dataset.view === 'home';
      homeFriendsBar.style.display = isHomeActive ? 'block' : 'none';
    }

    if (homeFriendsRow && accepted.length === 0) {
      const emptyMsg = document.createElement('span');
      emptyMsg.className = 'creator';
      emptyMsg.textContent = 'No friends added yet — click + Manage to add friends by @username.';
      homeFriendsRow.appendChild(emptyMsg);
    }

    if (rows.length === 0) {
      friendsList.appendChild(
        buildEmptyBox('No Friends Yet', 'Type a creator’s @username above and click + Add!')
      );
      return;
    }

    const now = Date.now();

    rows.forEach((row) => {
      const isIncoming = row.receiver_id === currentUser?.id;
      const friendId = isIncoming ? row.sender_id : row.receiver_id;
      const friendProf = cachedProfilesMap.get(friendId);
      const friendName = friendProf ? `@${friendProf.username}` : 'Unknown Player';

      const lastSeenMs = friendProf?.last_seen_at
        ? new Date(friendProf.last_seen_at).getTime()
        : 0;
      const isPlayingNow =
        row.status === 'accepted' &&
        Boolean(friendProf?.current_game_id) &&
        now - lastSeenMs < 60000;

      // 1. Add accepted friends to the Home tab live strip
      if (row.status === 'accepted' && homeFriendsRow) {
        const chip = document.createElement('div');
        chip.className = 'friend-chip-card';

        const leftGroup = document.createElement('div');
        leftGroup.className = 'friend-left-group';

        const left = document.createElement('div');
        const nameDiv = document.createElement('div');
        nameDiv.className = 'friend-chip-name';
        nameDiv.textContent = friendName;

        const statDiv = document.createElement('div');
        statDiv.className = isPlayingNow ? 'friend-chip-status live' : 'friend-chip-status';
        statDiv.textContent = isPlayingNow
          ? `● Playing ${friendProf?.current_game_title || 'a game'}`
          : 'Offline / In Menu';

        left.append(nameDiv, statDiv);
        leftGroup.append(createFriendAvatarBadge(friendProf), left);
        chip.appendChild(leftGroup);

        if (isPlayingNow && friendProf?.current_game_id) {
          const joinBtn = document.createElement('a');
          joinBtn.href = `/play.html?id=${encodeURIComponent(friendProf.current_game_id)}`;
          joinBtn.className = 'btn btn-primary btn-sm';
          joinBtn.textContent = 'Join';
          chip.appendChild(joinBtn);
        }

        homeFriendsRow.appendChild(chip);
      }

      // 2. Add all friends & pending requests to the Me tab list
      const card = document.createElement('div');
      card.className = 'report-card';

      const infoGroup = document.createElement('div');
      infoGroup.className = 'friend-left-group';

      const info = document.createElement('div');
      const title = document.createElement('h4');
      title.textContent = friendName;

      const statusLine = document.createElement('p');
      statusLine.className = 'creator';

      const actions = document.createElement('div');
      actions.className = 'card-actions';

      if (row.status === 'pending') {
        if (isIncoming) {
          statusLine.textContent = 'Sent you a friend request';
          const acceptBtn = document.createElement('button');
          acceptBtn.type = 'button';
          acceptBtn.className = 'btn btn-primary btn-sm';
          acceptBtn.textContent = 'Accept';
          acceptBtn.addEventListener('click', async () => {
            await acceptFriendRequest(row.id);
            await renderFriendsSection();
          });

          const declineBtn = document.createElement('button');
          declineBtn.type = 'button';
          declineBtn.className = 'btn btn-neutral btn-sm';
          declineBtn.textContent = 'Decline';
          declineBtn.addEventListener('click', async () => {
            await removeFriendship(row.id);
            await renderFriendsSection();
          });
          actions.append(acceptBtn, declineBtn);
        } else {
          statusLine.textContent = 'Friend request pending...';
          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'btn btn-neutral btn-sm';
          cancelBtn.textContent = 'Cancel';
          cancelBtn.addEventListener('click', async () => {
            await removeFriendship(row.id);
            await renderFriendsSection();
          });
          actions.appendChild(cancelBtn);
        }
      } else {
        if (isPlayingNow && friendProf?.current_game_id) {
          statusLine.textContent = `● Playing ${friendProf.current_game_title || 'a game'}`;
          statusLine.style.color = '#22c55e';

          const joinLink = document.createElement('a');
          joinLink.href = `/play.html?id=${encodeURIComponent(friendProf.current_game_id)}`;
          joinLink.className = 'btn btn-primary btn-sm';
          joinLink.textContent = 'Join Game';
          actions.appendChild(joinLink);
        } else {
          statusLine.textContent = 'Offline / In Menu';
        }

        const unfriendBtn = document.createElement('button');
        unfriendBtn.type = 'button';
        unfriendBtn.className = 'btn btn-neutral btn-sm';
        unfriendBtn.textContent = 'Unfriend';
        unfriendBtn.addEventListener('click', async () => {
          await removeFriendship(row.id);
          await renderFriendsSection();
        });
        actions.appendChild(unfriendBtn);
      }

      info.append(title, statusLine);
      infoGroup.append(createFriendAvatarBadge(friendProf), info);
      card.append(infoGroup, actions);
      friendsList.appendChild(card);

      card.append(info, actions);
      friendsList.appendChild(card);
    });
  } catch (err) {
    console.error('Friends load error:', err);
  }
}

sendFriendReqBtn?.addEventListener('click', async () => {
  if (!currentUser) {
    authModal.showModal();
    return;
  }
  const targetName = addFriendInput?.value.trim() || '';
  if (!targetName) return;

  sendFriendReqBtn.disabled = true;
  try {
    await sendFriendRequest(currentUser.id, targetName);
    if (addFriendInput) addFriendInput.value = '';
    await renderFriendsSection();
  } catch (err) {
    alert((err as Error).message);
  } finally {
    sendFriendReqBtn.disabled = false;
  }
});

// --- ADMIN MODERATOR QUEUE ---
const adminModSection = document.getElementById('adminModSection') as HTMLDivElement | null;
const openReportsCount = document.getElementById('openReportsCount') as HTMLSpanElement | null;
const adminReportsList = document.getElementById('adminReportsList') as HTMLDivElement | null;

async function renderAdminReports(): Promise<void> {
  if (!adminModSection || !adminReportsList || !openReportsCount) return;

  if (!isAdmin) {
    adminModSection.style.display = 'none';
    return;
  }

  adminModSection.style.display = 'block';
  const [reports, pendingUsers] = await Promise.all([
    fetchOpenReports(),
    fetchPendingVerifications(),
  ]);

  openReportsCount.textContent = String(reports.length + pendingUsers.length);
  adminReportsList.innerHTML = '';

  const modToolCard = document.createElement('div');
  modToolCard.className = 'report-card';

  const toolLeft = document.createElement('div');
  const toolTitle = document.createElement('h4');
  toolTitle.textContent = 'User Moderation';
  const toolSub = document.createElement('p');
  toolSub.className = 'creator';
  toolSub.textContent = 'Look up any @username to suspend, ban, reset name, or reinstate.';
  toolLeft.append(toolTitle, toolSub);

  const toolControls = document.createElement('div');
  toolControls.className = 'card-actions';

  const lookupInput = document.createElement('input');
  lookupInput.type = 'text';
  lookupInput.className = 'text-input search-input';
  lookupInput.placeholder = 'Enter @username...';

  const suspendBtn = document.createElement('button');
  suspendBtn.type = 'button';
  suspendBtn.className = 'btn btn-neutral btn-sm';
  suspendBtn.textContent = 'Suspend';
  suspendBtn.addEventListener('click', async () => {
    const target = await findProfileByUsername(lookupInput.value);
    if (!target) return alert('User not found.');
    if (target.role === 'admin') return alert('Cannot suspend an admin.');
    const reason = prompt('Suspension reason:', 'Spamming false reports') || 'Rule violation';
    await moderateUserAccount(target.id, 'suspended', reason, false);
    alert(`@${target.username} has been suspended.`);
  });

  const banBtn = document.createElement('button');
  banBtn.type = 'button';
  banBtn.className = 'btn btn-primary btn-sm';
  banBtn.textContent = 'Ban + Reset Name';
  banBtn.addEventListener('click', async () => {
    const target = await findProfileByUsername(lookupInput.value);
    if (!target) return alert('User not found.');
    if (target.role === 'admin') return alert('Cannot ban an admin.');
    const reason = prompt('Ban reason:', 'Inappropriate username / severe violation') || 'Permanent ban';
    await moderateUserAccount(target.id, 'banned', reason, true);
    alert(`@${target.username} has been banned and their username was reset.`);
  });

  const unbanBtn = document.createElement('button');
  unbanBtn.type = 'button';
  unbanBtn.className = 'btn btn-neutral btn-sm';
  unbanBtn.textContent = 'Reinstate';
  unbanBtn.addEventListener('click', async () => {
    const target = await findProfileByUsername(lookupInput.value);
    if (!target) return alert('User not found.');
    await reinstateUserAccount(target.id);
    alert(`@${target.username} is active again.`);
  });

  toolControls.append(lookupInput, suspendBtn, banBtn, unbanBtn);
  modToolCard.append(toolLeft, toolControls);
  adminReportsList.appendChild(modToolCard);

  if (reports.length === 0 && pendingUsers.length === 0) {
    adminReportsList.appendChild(
      buildEmptyBox('Queue Clear', 'No open reports or verification requests right now.')
    );
    return;
  }

  pendingUsers.forEach((applicant) => {
    const row = document.createElement('div');
    row.className = 'report-card';

    const info = document.createElement('div');
    const title = document.createElement('h4');
    title.textContent = `Verification Request — @${applicant.username}`;
    const desc = document.createElement('p');
    desc.className = 'creator';
    desc.textContent = applicant.verify_pitch || 'No pitch provided.';
    info.append(title, desc);

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    const declineBtn = document.createElement('button');
    declineBtn.type = 'button';
    declineBtn.className = 'btn btn-neutral btn-sm';
    declineBtn.textContent = 'Decline';
    declineBtn.addEventListener('click', async () => {
      await setCreatorVerification(applicant.id, false);
      await renderAdminReports();
    });

    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'btn btn-primary btn-sm';
    approveBtn.textContent = '✓ Approve';
    approveBtn.addEventListener('click', async () => {
      await setCreatorVerification(applicant.id, true);
      await renderAdminReports();
    });

    actions.append(declineBtn, approveBtn);
    row.append(info, actions);
    adminReportsList.appendChild(row);
  });

  reports.forEach((rep: CloudReport) => {
    const row = document.createElement('div');
    row.className = 'report-card';

    const info = document.createElement('div');
    const title = document.createElement('h4');
    const byLine = rep.reporter_username ? ` (reported by @${rep.reporter_username})` : '';
    title.textContent = `${rep.game_title} — [${rep.reason.toUpperCase()}]${byLine}`;
    const desc = document.createElement('p');
    desc.className = 'creator';
    desc.textContent = rep.details || 'No extra details provided.';
    info.append(title, desc);

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    const inspectLink = document.createElement('a');
    inspectLink.href = `/play.html?id=${encodeURIComponent(rep.game_id)}`;
    inspectLink.className = 'btn btn-neutral btn-sm';
    inspectLink.textContent = 'Inspect';

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'btn btn-neutral btn-sm';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.addEventListener('click', async () => {
      await dismissCloudReport(rep.id);
      await renderAdminReports();
    });

    const slopTakeDownBtn = document.createElement('button');
    slopTakeDownBtn.type = 'button';
    slopTakeDownBtn.className = 'btn btn-neutral btn-sm';
    slopTakeDownBtn.textContent = 'Take Down (Slop)';
    slopTakeDownBtn.addEventListener('click', async () => {
      const target = cachedCloudGames.find((g) => g.id === rep.game_id);
      await takeDownSlopGame(rep.game_id, target?.owner_id);
      await dismissCloudReport(rep.id);
      await renderAllGrids();
      await renderAdminReports();
    });

    if (rep.reporter_id && rep.reporter_id !== currentUser?.id) {
      const suspendReporterBtn = document.createElement('button');
      suspendReporterBtn.type = 'button';
      suspendReporterBtn.className = 'btn btn-primary btn-sm';
      suspendReporterBtn.textContent = 'Suspend Reporter';
      suspendReporterBtn.addEventListener('click', async () => {
        await moderateUserAccount(rep.reporter_id!, 'suspended', 'Spamming false reports', false);
        await dismissCloudReport(rep.id);
        await renderAdminReports();
      });
      actions.appendChild(suspendReporterBtn);
    }

    actions.append(inspectLink, dismissBtn, slopTakeDownBtn);
    row.append(info, actions);
    adminReportsList.appendChild(row);
  });
}

// --- NAVBAR VIEW SWITCHER ---
jumpToFriendsBtn?.addEventListener('click', () => {
  document.querySelector<HTMLButtonElement>('.nav-tab[data-view="me"]')?.click();
});

navTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    navTabs.forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');

    const view = tab.dataset.view;
    if (view === 'home') {
      homeHero.style.display = 'grid';
      if (homeFriendsBar && currentUser) homeFriendsBar.style.display = 'block';
      gamesSection.style.display = 'block';
      gamesHeading.textContent = 'Games';
      meSection.style.display = 'none';
    } else if (view === 'games') {
      homeHero.style.display = 'none';
      if (homeFriendsBar) homeFriendsBar.style.display = 'none';
      gamesSection.style.display = 'block';
      gamesHeading.textContent = 'All Games';
      meSection.style.display = 'none';
    } else if (view === 'me') {
      homeHero.style.display = 'none';
      if (homeFriendsBar) homeFriendsBar.style.display = 'none';
      gamesSection.style.display = 'none';
      meSection.style.display = 'block';
    }
  });
});
// --- UPLOAD MODAL & SCANNER ---
openUploadBtn.addEventListener('click', () => {
  if (!currentUser) {
    authErrorBanner.style.display = 'none';
    authModal.showModal();
    return;
  }
  modal.showModal();
});

closeModalBtn.addEventListener('click', () => modal.close());

modeTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    modeTabs.forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    currentMode = tab.dataset.mode as HostingMode;

    chunkedFields.style.display = currentMode === 'chunked' ? 'block' : 'none';
    externalFields.style.display = currentMode === 'external' ? 'block' : 'none';
    scanBanner.style.display = 'none';
  });
});

inputThumb.addEventListener('change', async () => {
  const file = inputThumb.files?.[0];
  if (!file) {
    pendingThumbnailUrl = undefined;
    thumbPreview.style.display = 'none';
    return;
  }
  try {
    pendingThumbnailUrl = await compressThumbnailImage(file);
    thumbPreview.src = pendingThumbnailUrl;
    thumbPreview.style.display = 'block';
  } catch {
    alert('Could not process that thumbnail image.');
  }
});

inputFile.addEventListener('change', async () => {
  const file = inputFile.files?.[0];
  if (!file) return;

  scanBanner.style.display = 'block';
  scanBanner.textContent = 'Scanning file...';
  scanBanner.className = 'scan-banner';

  lastScan = await scanGameFile(file);

  if (!lastScan.valid) {
    scanBanner.textContent = lastScan.error || 'Invalid file.';
    scanBanner.classList.add('scan-error');
    return;
  }

  scanBanner.textContent = `Detected: ${lastScan.badgeLabel}`;
  scanBanner.classList.add('scan-ok');
});

publishBtn.addEventListener('click', async () => {
  if (!currentUser) {
    authModal.showModal();
    return;
  }

  const title = inputTitle.value.trim() || 'Untitled Build';
  const genre = (inputGenre.value as GenreType) || 'Other';
  const subGenre = inputSubGenre?.value.trim() || 'General';
  const description = inputDescription.value.trim() || 'No description provided.';
  if (!isTextClean(title) || !isTextClean(description)) {
    alert('The title and/or description is not allowed. Please choose something else.');
    return;
  }

  const creatorHandle = `@${currentProfile.username}`;

  publishBtn.disabled = true;

  try {
    if (currentMode === 'chunked') {
      const file = inputFile.files?.[0];
      if (!file || !lastScan?.valid) {
        alert('Please pick a valid .html or .sb3 file first.');
        publishBtn.disabled = false;
        return;
      }

      const tempGameId = `game_${Date.now()}`;
      publishBtn.textContent = 'Uploading 0%...';

      const chunkPaths = await uploadFileInChunks(tempGameId, file, (pct) => {
        publishBtn.textContent = `Uploading ${pct}%...`;
      });

      publishBtn.textContent = 'Saving...';

      const { error } = await supabase.from('games').insert({
        owner_id: currentUser.id,
        title,
        description,
        genre,
        sub_genre: subGenre,
        creator: creatorHandle,
        engine: lastScan.detectedEngine,
        hosting_mode: 'chunked',
        status: 'active',
        chunk_paths: chunkPaths,
        file_mime_type: file.type || 'application/octet-stream',
        thumbnail_url: pendingThumbnailUrl,
        is_open_source: lastScan.isOpenSourceLocked,
      });

      if (error) throw new Error(error.message);
    } else {
      const url = inputUrl.value.trim();
      const engine = inputEngine.value as EngineType;
      if (!url) {
        alert('Please enter a valid game URL.');
        publishBtn.disabled = false;
        return;
      }

      publishBtn.textContent = 'Saving...';

      const { error } = await supabase.from('games').insert({
        owner_id: currentUser.id,
        title,
        description,
        genre,
        sub_genre: subGenre,
        creator: creatorHandle,
        engine,
        hosting_mode: 'external',
        status: 'active',
        external_url: url,
        chunk_paths: [],
        thumbnail_url: pendingThumbnailUrl,
        is_open_source: engine === 'scratch',
      });

      if (error) throw new Error(error.message);
    }

    inputTitle.value = '';
    if (inputSubGenre) inputSubGenre.value = '';
    inputDescription.value = '';
    inputThumb.value = '';
    thumbPreview.style.display = 'none';
    pendingThumbnailUrl = undefined;
    inputFile.value = '';
    inputUrl.value = '';
    scanBanner.style.display = 'none';
    modal.close();
    await renderAllGrids();
  } catch (err) {
    alert(`Upload failed: ${(err as Error).message}`);
  } finally {
    publishBtn.disabled = false;
    publishBtn.textContent = 'Publish';
  }
});

// --- SEARCH, SORT & ENGINE FILTER CHIPS ---
gameSearchInput?.addEventListener('focus', () => {
  gameSearchInput.removeAttribute('readonly');
});

gameSearchInput?.addEventListener('input', () => {
  searchQuery = gameSearchInput.value.trim();
  applyStorefrontFilters();
});

gameSortSelect?.addEventListener('change', () => {
  sortOrder = (gameSortSelect.value as 'discovery' | 'newest' | 'popular' | 'az') || 'discovery';
  applyStorefrontFilters();
});

const chips = document.querySelectorAll<HTMLButtonElement>('.filter-chip');
chips.forEach((chip) => {
  chip.addEventListener('click', () => {
    chips.forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    selectedEngineFilter = chip.dataset.engine || 'all';
    applyStorefrontFilters();
  });
});

// --- AUTH SESSION SYNC ---
supabase.auth.onAuthStateChange(async (_event, session) => {
  currentUser = session?.user ?? null;

  if (currentUser) {
    openAuthBtn.textContent = `@${currentProfile.username}`;
    logoutBtn.style.display = 'inline-block';

    const cloudProf = await fetchCloudProfile(currentUser.id);
    if (cloudProf) {
      isAdmin = cloudProf.role === 'admin';
      currentProfile = {
        username: cloudProf.username,
        bio: cloudProf.bio,
        avatarColor: cloudProf.avatar_color,
        avatarEmoji: cloudProf.avatar_emoji,
        avatarImageUrl: cloudProf.avatar_image_url,
        bannerStyle: cloudProf.banner_style,
      };
      saveUserProfile(currentProfile);
      renderProfile();
      openAuthBtn.textContent = `@${currentProfile.username}`;

      if (cloudProf.is_verified) {
        profileDisplayName.textContent = `@${currentProfile.username} ✓`;
        if (openVerifyModalBtn) {
          openVerifyModalBtn.textContent = '✓ Verified Creator';
          openVerifyModalBtn.disabled = true;
        }
      } else if (cloudProf.verify_status === 'pending' && openVerifyModalBtn) {
        openVerifyModalBtn.textContent = '⏳ Review Pending';
        openVerifyModalBtn.disabled = true;
      } else if (openVerifyModalBtn) {
        openVerifyModalBtn.textContent = '✓ Get Verified';
        openVerifyModalBtn.disabled = false;
      }

      if (cloudProf.account_status === 'suspended' || cloudProf.account_status === 'banned') {
        const label = cloudProf.account_status === 'banned' ? 'PERMANENTLY BANNED' : 'SUSPENDED';
        profileDisplayName.textContent = `@${cloudProf.username} [${label}]`;
        profileBioText.textContent = `Reason: ${cloudProf.ban_reason || 'Violation of Grid Studio rules.'}`;
        openUploadBtn.disabled = true;
        openUploadBtn.textContent = label;
        openEditProfileBtn.style.display = 'none';
        if (openVerifyModalBtn) openVerifyModalBtn.style.display = 'none';
      }
    }
  } else {
    isAdmin = false;
    openAuthBtn.textContent = 'Log In';
    logoutBtn.style.display = 'none';
    if (openVerifyModalBtn) {
      openVerifyModalBtn.textContent = '✓ Get Verified';
      openVerifyModalBtn.disabled = false;
      openVerifyModalBtn.style.display = 'inline-block';
    }
  }

  await renderAllGrids();
  await renderAdminReports();
  await renderFriendsSection();
});

// --- CREATOR VERIFICATION MODAL ---
const verifyModal = document.getElementById('verifyModal') as HTMLDialogElement;
const openVerifyModalBtn = document.getElementById('openVerifyModalBtn') as HTMLButtonElement;
const closeVerifyModalBtn = document.getElementById('closeVerifyModalBtn') as HTMLButtonElement;

const verifyBody = verifyModal.querySelector('.modal-body') as HTMLDivElement;
verifyBody.innerHTML = '';

const verifyInfo = document.createElement('p');
verifyInfo.className = 'creator';
verifyInfo.textContent =
  'To prevent effortless shovelware, creators must submit a playable build for quality review before unlocking Paid Games & Verified status.';

const pitchLabel = document.createElement('label');
pitchLabel.className = 'field-label';
pitchLabel.textContent = 'Which of your published games should we test, and what makes it fun?';

const verifyPitchInput = document.createElement('textarea');
verifyPitchInput.className = 'text-input';
verifyPitchInput.rows = 3;
verifyPitchInput.placeholder =
  'e.g., Test my game "Cube Runner" — it has 5 levels, custom music, and zero bugs.';

const verifyStatusBanner = document.createElement('div');
verifyStatusBanner.className = 'scan-banner scan-ok';
verifyStatusBanner.style.display = 'none';

const verifyFooter = document.createElement('div');
verifyFooter.className = 'modal-footer';
const submitVerifyBtn = document.createElement('button');
submitVerifyBtn.type = 'button';
submitVerifyBtn.className = 'btn btn-primary';
submitVerifyBtn.textContent = 'Submit for Review';
verifyFooter.appendChild(submitVerifyBtn);

verifyBody.append(verifyInfo, pitchLabel, verifyPitchInput, verifyStatusBanner, verifyFooter);

openVerifyModalBtn?.addEventListener('click', () => {
  if (!currentUser) {
    authModal.showModal();
    return;
  }
  verifyStatusBanner.style.display = 'none';
  verifyModal.showModal();
});

closeVerifyModalBtn?.addEventListener('click', () => verifyModal.close());

submitVerifyBtn.addEventListener('click', async () => {
  if (!currentUser) return;

  const userGames = cachedCloudGames.filter((g) => g.owner_id === currentUser?.id);
  if (userGames.length === 0) {
    verifyStatusBanner.className = 'scan-banner scan-error';
    verifyStatusBanner.textContent = 'You must publish at least 1 playable game before applying!';
    verifyStatusBanner.style.display = 'block';
    return;
  }

  const pitch = verifyPitchInput.value.trim();
  if (!pitch) {
    verifyStatusBanner.className = 'scan-banner scan-error';
    verifyStatusBanner.textContent = 'Please tell us which game to review.';
    verifyStatusBanner.style.display = 'block';
    return;
  }

  submitVerifyBtn.disabled = true;
  await supabase
    .from('profiles')
    .update({ verify_status: 'pending', verify_pitch: pitch })
    .eq('id', currentUser.id);

  verifyStatusBanner.className = 'scan-banner scan-ok';
  verifyStatusBanner.textContent = 'Application sent! @zappyrock will play-test your build soon.';
  verifyStatusBanner.style.display = 'block';
  submitVerifyBtn.disabled = false;
  openVerifyModalBtn.textContent = '⏳ Review Pending';
  setTimeout(() => verifyModal.close(), 1400);
});

renderAllGrids();
