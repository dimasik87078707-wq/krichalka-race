const socket = io();

const CARS = ['🚗', '🏎️', '🚕', '🚙', '🚘', '🚓', '🚐', '🛻', '🚑', '🚒', '🚚', '🚛', '🚌', '🚜', '🏍️', '🛵'];
const PLAYERS_PER_COLUMN = 26;
const VOICE_GATE = 0.1;
const VOICE_GAIN = 2;
const state = {
  role: null,
  roomCode: null,
  hostToken: null,
  playerId: null,
  selectedCar: CARS[0],
  mediaStream: null,
  audioContext: null,
  analyser: null,
  meterFrame: null,
  micEnabled: false,
  latestState: null,
  raceRows: new Map(),
  raceSections: [],
  shownWinner: null
};

const $ = (selector) => document.querySelector(selector);
const screens = [...document.querySelectorAll('.screen')];

function showScreen(id) {
  screens.forEach((screen) => screen.classList.toggle('active', screen.id === id));
  state.role = id === 'hostScreen' ? 'host' : id === 'playerScreen' ? 'player' : null;
}

function setStatus(id, text, live = false) {
  const element = $(id);
  element.textContent = text;
  element.classList.toggle('live', live);
}

function saveSession() {
  if (state.role === 'host') {
    sessionStorage.setItem('race-host', JSON.stringify({ code: state.roomCode, token: state.hostToken }));
  } else if (state.role === 'player') {
    sessionStorage.setItem('race-player', JSON.stringify({ code: state.roomCode, id: state.playerId }));
  }
}

function getSavedHost() {
  try { return JSON.parse(sessionStorage.getItem('race-host')); } catch (_) { return null; }
}

function getSavedPlayer() {
  try { return JSON.parse(sessionStorage.getItem('race-player')); } catch (_) { return null; }
}

function showJoinView() {
  $('#joinView').hidden = false;
  $('#playView').hidden = true;
}

function showPlayView() {
  $('#joinView').hidden = true;
  $('#playView').hidden = false;
}

function renderCars() {
  const picker = $('#carPicker');
  picker.replaceChildren();
  CARS.forEach((car) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `car-option${car === state.selectedCar ? ' selected' : ''}`;
    button.textContent = car;
    button.setAttribute('aria-label', `Выбрать машинку ${car}`);
    button.addEventListener('click', () => {
      state.selectedCar = car;
      renderCars();
    });
    picker.append(button);
  });
}

function createRace() {
  socket.emit('host:create', (result) => {
    if (!result.ok) return;
    state.roomCode = result.code;
    state.hostToken = result.token;
    state.latestState = result.state;
    saveSession();
    showScreen('hostScreen');
    renderHostState(result.state);
  });
}

function renderHostState(race) {
  state.latestState = race;
  $('#hostScreen').classList.toggle('race-mode', race.phase !== 'lobby');
  $('#winnerModal').hidden = true;
  if ($('#roomCode').textContent !== race.code) {
    $('#roomCode').textContent = race.code;
    $('#qrCode').src = `/api/qr/${race.code}`;
  }
  renderHostTrack(race);

  const hasPlayers = race.players.some((player) => player.connected);
  const countdown = $('#countdown');
  countdown.hidden = race.phase !== 'countdown';
  updateCountdownDisplay();

  if (race.phase === 'lobby') {
    $('#hostMessage').textContent = hasPlayers ? `Игроков: ${race.players.length}` : 'Ждём игроков';
  } else if (race.phase === 'running') {
    $('#hostMessage').textContent = 'Гонка идёт!';
  } else if (race.phase === 'finished') {
    const winner = race.players.find((player) => player.id === race.winner);
    $('#hostMessage').textContent = winner ? `Победитель: ${winner.name}` : 'Гонка завершена';
    if (winner) showWinner(race, winner);
  } else {
    $('#winnerModal').hidden = true;
  }

  $('#startRace').disabled =
    !hasPlayers ||
    race.phase === 'running' ||
    race.phase === 'countdown' ||
    race.phase === 'finished';
  $('#resetRace').disabled = race.phase === 'lobby';
  if (race.phase === 'lobby') state.shownWinner = null;
}

function renderHostTrack(race) {
  const track = $('#raceTrack');
  const activeIds = new Set(race.players.map((player) => player.id));

  for (const [id, row] of state.raceRows) {
    if (!activeIds.has(id)) {
      row.remove();
      state.raceRows.delete(id);
    }
  }

  const split = race.players.length > PLAYERS_PER_COLUMN;
  track.classList.toggle('split', split);
  const sectionCount = split ? 2 : 1;
  if (state.raceSections.length !== sectionCount) {
    track.replaceChildren();
    state.raceSections = Array.from({ length: sectionCount }, () => {
      const element = document.createElement('div');
      element.className = 'race-section';
      let label = null;
      if (split) {
        label = document.createElement('div');
        label.className = 'race-section-label';
        element.append(label);
      }
      const rows = document.createElement('div');
      rows.className = 'race-section-rows';
      element.append(rows);
      track.append(element);
      return { label, rows };
    });
  }

  const sections = split
    ? [
        race.players.slice(0, PLAYERS_PER_COLUMN),
        race.players.slice(PLAYERS_PER_COLUMN)
      ]
    : [race.players];

  sections.forEach((players, sectionIndex) => {
    const section = state.raceSections[sectionIndex];
    if (section.label) {
      section.label.textContent = sectionIndex === 0
        ? `Участники 1–${PLAYERS_PER_COLUMN}`
        : `Участники ${PLAYERS_PER_COLUMN + 1}–${PLAYERS_PER_COLUMN + players.length}`;
    }

    players.forEach((player) => {
      let row = state.raceRows.get(player.id);
      if (!row) {
        row = document.createElement('div');
        row.className = 'race-row';
        const lane = document.createElement('span');
        lane.className = 'race-lane';
        const racer = document.createElement('span');
        racer.className = 'racer';
        const name = document.createElement('span');
        name.className = 'name';
        const vehicle = document.createElement('span');
        vehicle.className = 'vehicle';
        const exhaust = document.createElement('span');
        exhaust.className = 'exhaust';
        exhaust.setAttribute('aria-hidden', 'true');
        const car = document.createElement('span');
        car.className = 'car';
        vehicle.append(exhaust, car);
        racer.append(name, vehicle);
        lane.append(racer);
        row.append(lane);
        state.raceRows.set(player.id, row);
      }

      row.style.setProperty('--position', player.position);
      row.querySelector('.name').textContent = player.name;
      const lane = row.querySelector('.race-lane');
      lane.querySelector('.racer').style.setProperty('--position', player.position);
      const vehicle = lane.querySelector('.vehicle');
      vehicle.querySelector('.exhaust').classList.toggle('moving', player.moving);
      vehicle.querySelector('.car').textContent = player.car;
      if (row.parentElement !== section.rows) section.rows.append(row);
    });
  });
}

function formatRaceTime(milliseconds) {
  if (!Number.isFinite(milliseconds)) return '—';
  const totalCentiseconds = Math.floor(milliseconds / 10);
  const minutes = Math.floor(totalCentiseconds / 6000);
  const seconds = Math.floor((totalCentiseconds % 6000) / 100);
  const centiseconds = totalCentiseconds % 100;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}`;
}

function showWinner(race, winner) {
  $('#winnerName').textContent = winner.name;
  $('#winnerTime').textContent = formatRaceTime(race.raceTimeMs);
  $('#winnerModal').hidden = false;
  if (state.shownWinner !== winner.id) {
    state.shownWinner = winner.id;
    const fireworks = $('.fireworks');
    fireworks.replaceChildren();
    for (let index = 0; index < 28; index += 1) {
      const spark = document.createElement('span');
      spark.className = 'spark';
      const angle = Math.random() * Math.PI * 2;
      const distance = 55 + Math.random() * 105;
      spark.style.setProperty('--spark-x', `${Math.cos(angle) * distance}px`);
      spark.style.setProperty('--spark-y', `${Math.sin(angle) * distance}px`);
      spark.style.setProperty('--delay', `${Math.random() * .5}s`);
      spark.style.setProperty('--hue', `${Math.floor(Math.random() * 360)}`);
      fireworks.append(spark);
    }
  }
}

function updateCountdownDisplay() {
  const race = state.latestState;
  if (!race || race.phase !== 'countdown') return;
  const remaining = Math.max(0, race.countdownAt - Date.now());
  const seconds = Math.min(5, Math.max(1, Math.ceil(remaining / 1000) - 1));
  const label = remaining <= 1000
    ? 'ПОЕХАЛИ!!!'
    : String(seconds);
  if (state.role === 'host') {
    const countdown = $('#countdown');
    countdown.textContent = label;
    countdown.classList.toggle('go', label === 'ПОЕХАЛИ!!!');
  }
  if (state.role === 'player') $('#gameMessage').textContent = label;
}

function resumeHost(saved) {
  if (!saved) return false;
  showScreen('hostScreen');
  socket.emit('host:resume', saved, (result) => {
    if (!result.ok) {
      sessionStorage.removeItem('race-host');
      showScreen('home');
      return;
    }
    state.roomCode = saved.code;
    state.hostToken = saved.token;
    renderHostState(result.state);
  });
  return true;
}

function joinRace() {
  const code = $('#roomInput').value.trim().toUpperCase();
  const name = $('#nameInput').value.trim();
  $('#joinError').textContent = '';
  socket.emit('player:join', { code, name, car: state.selectedCar }, (result) => {
    if (!result.ok) {
      $('#joinError').textContent = result.error;
      return;
    }
    state.roomCode = code;
    state.playerId = result.id;
    const joinedPlayer = result.state.players.find((player) => player.id === result.id);
    if (joinedPlayer) state.selectedCar = joinedPlayer.car;
    saveSession();
    showPlayView();
    $('#playerName').textContent = name;
    $('#playerCar').textContent = joinedPlayer?.car || state.selectedCar;
    setStatus('#playerStatus', 'Подключено', true);
  });
}

function resumePlayer(saved) {
  if (!saved) return false;
  showScreen('playerScreen');
  showJoinView();
  socket.emit('player:resume', saved, (result) => {
    if (!result.ok) {
      sessionStorage.removeItem('race-player');
      return;
    }
    state.roomCode = saved.code;
    state.playerId = saved.id;
    const player = result.state.players.find((item) => item.id === saved.id);
    if (player) {
      state.selectedCar = player.car;
      $('#playerName').textContent = player.name;
      $('#playerCar').textContent = player.car;
      showPlayView();
      setStatus('#playerStatus', 'Подключено', true);
    }
  });
  return true;
}

function renderPlayerState(race) {
  state.latestState = race;
  const player = race.players.find((item) => item.id === state.playerId);
  if (!player) return;

  $('#playerCar').textContent = player.car;
  const progress = player.position;
  const playerVehicle = $('#playerVehicle');
  playerVehicle.style.transform = `translateX(${Math.round(progress / 100 * 12)}px)`;
  playerVehicle.querySelector('.exhaust').classList.toggle('moving', player.moving);
  const playerCar = $('#playerCar');
  playerCar.classList.add('car');
  if (race.phase === 'countdown') {
    updateCountdownDisplay();
  } else if (race.phase === 'running') {
    $('#gameMessage').textContent = progress >= 100 ? 'Финиш!' : 'Кричите громче!';
  } else if (race.phase === 'finished') {
    $('#gameMessage').textContent = player.rank === 1
      ? '🏆 Вы победили!'
      : 'Гонка закончена';
  } else {
    $('#gameMessage').textContent = 'Ожидание старта...';
  }
}

async function toggleMicrophone() {
  if (state.micEnabled) {
    stopMicrophone();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    $('#gameMessage').textContent = 'Микрофон недоступен в этом браузере';
    return;
  }

  try {
    state.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false }
    });
    state.audioContext = new (window.AudioContext || window.webkitAudioContext)();
    await state.audioContext.resume();
    const source = state.audioContext.createMediaStreamSource(state.mediaStream);
    state.analyser = state.audioContext.createAnalyser();
    state.analyser.fftSize = 512;
    state.analyser.smoothingTimeConstant = .75;
    source.connect(state.analyser);
    state.micEnabled = true;
    $('#micButton').classList.add('recording');
    $('#micLabel').textContent = 'Выключить микрофон';
    monitorVolume();
  } catch (error) {
    $('#gameMessage').textContent = 'Нужен доступ к микрофону';
  }
}

function monitorVolume() {
  if (!state.micEnabled || !state.analyser) return;
  const values = new Uint8Array(state.analyser.frequencyBinCount);
  state.analyser.getByteFrequencyData(values);
  let sum = 0;
  for (const value of values) sum += value * value;
  const rms = Math.sqrt(sum / values.length) / 255;
  const volume = Math.max(0, Math.min(1, (rms - VOICE_GATE) * VOICE_GAIN));
  $('#volumeMeter').style.width = `${Math.round(volume * 100)}%`;
  socket.emit('player:volume', volume);
  state.meterFrame = requestAnimationFrame(monitorVolume);
}

function stopMicrophone() {
  state.micEnabled = false;
  cancelAnimationFrame(state.meterFrame);
  state.mediaStream?.getTracks().forEach((track) => track.stop());
  state.mediaStream = null;
  state.audioContext?.close();
  state.audioContext = null;
  state.analyser = null;
  $('#volumeMeter').style.width = '0';
  $('#micButton').classList.remove('recording');
  $('#micLabel').textContent = 'Включить микрофон';
}

socket.on('connect', () => {
  setStatus('#hostStatus', 'Подключено', true);
  setStatus('#playerStatus', 'Подключено', true);
});

socket.on('disconnect', () => {
  setStatus('#hostStatus', 'Нет связи');
  setStatus('#playerStatus', 'Нет связи');
});

socket.on('state', (race) => {
  if (state.role === 'host') renderHostState(race);
  if (state.role === 'player') renderPlayerState(race);
});

$('#createRace').addEventListener('click', createRace);
$('#hostBack').addEventListener('click', () => showScreen('home'));
$('#playerBack').addEventListener('click', () => {
  stopMicrophone();
  showScreen('home');
});
$('#joinRace').addEventListener('click', joinRace);
$('#micButton').addEventListener('click', toggleMicrophone);

$('#startRace').addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) await $('#hostScreen').requestFullscreen();
  } catch (error) {
    $('#hostMessage').textContent = 'Гонка откроется на весь экран приложения';
  }
  socket.emit('host:start', { code: state.roomCode, token: state.hostToken }, (result) => {
    if (!result.ok) $('#hostMessage').textContent = result.error;
  });
});

function resetRace() {
  $('#winnerModal').hidden = true;
  socket.emit('host:reset', { code: state.roomCode, token: state.hostToken }, (result) => {
    if (!result?.ok) {
      $('#hostMessage').textContent = result?.error || 'Не удалось сбросить гонку';
    }
  });
}

$('#resetRace').addEventListener('click', resetRace);
$('#winnerReset').addEventListener('click', resetRace);

$('#fullscreenButton').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await $('#hostScreen').requestFullscreen();
    }
  } catch (error) {
    $('#hostMessage').textContent = 'Не удалось включить полноэкранный режим';
  }
});

document.addEventListener('fullscreenchange', () => {
  const active = Boolean(document.fullscreenElement);
  $('#fullscreenButton').textContent = active ? 'Выйти из полного экрана' : 'На весь экран';
  $('#fullscreenButton').setAttribute('aria-pressed', String(active));
});

renderCars();
setInterval(updateCountdownDisplay, 100);

const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) {
  showScreen('playerScreen');
  $('#roomInput').value = urlRoom.toUpperCase();
}

if (!urlRoom && !resumeHost(getSavedHost())) {
  resumePlayer(getSavedPlayer());
}
