const socket = io();

const CARS = ['🚗', '🏎️', '🚕', '🚙', '🚘', '🚓', '🚐', '🛻'];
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
  latestState: null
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
  $('#roomCode').textContent = race.code;
  $('#qrCode').src = `/api/qr/${race.code}?t=${Date.now()}`;

  const track = $('#raceTrack');
  track.replaceChildren();
  race.players.forEach((player) => {
    const row = document.createElement('div');
    row.className = 'race-row';
    row.style.setProperty('--position', player.position);

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = player.name;

    const car = document.createElement('span');
    car.className = 'car';
    car.textContent = player.car;

    row.append(name, car);
    track.append(row);
  });

  const hasPlayers = race.players.some((player) => player.connected);
  const countdown = $('#countdown');
  if (race.phase === 'countdown') {
    countdown.hidden = false;
    const remaining = Math.max(0, race.countdownAt - Date.now());
    countdown.textContent = remaining > 2000 ? '3' : remaining > 1000 ? '2' : remaining > 0 ? '1' : 'Го!';
  } else {
    countdown.hidden = true;
  }

  if (race.phase === 'lobby') {
    $('#hostMessage').textContent = hasPlayers ? `Игроков: ${race.players.length}` : 'Ждём игроков';
  } else if (race.phase === 'running') {
    $('#hostMessage').textContent = 'Гонка идёт!';
  } else if (race.phase === 'finished') {
    const winner = race.players.find((player) => player.id === race.winner);
    $('#hostMessage').textContent = winner ? `Победитель: ${winner.name}` : 'Гонка завершена';
  }

  $('#startRace').disabled =
    !hasPlayers ||
    race.phase === 'running' ||
    race.phase === 'countdown' ||
    race.phase === 'finished';
  $('#resetRace').disabled = race.phase === 'lobby';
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
    saveSession();
    showPlayView();
    $('#playerName').textContent = name;
    $('#playerCar').textContent = state.selectedCar;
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

  const progress = player.position;
  $('#playerCar').style.transform = `translateX(${Math.round(progress / 100 * 12)}px)`;
  if (race.phase === 'countdown') {
    const remaining = Math.max(0, race.countdownAt - Date.now());
    $('#gameMessage').textContent = remaining > 2000 ? '3' : remaining > 1000 ? '2' : remaining > 0 ? '1' : 'Го!';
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
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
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
  const volume = Math.max(0, Math.min(1, rms * 4.2));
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

$('#startRace').addEventListener('click', () => {
  socket.emit('host:start', { code: state.roomCode, token: state.hostToken }, (result) => {
    if (!result.ok) $('#hostMessage').textContent = result.error;
  });
});

$('#resetRace').addEventListener('click', () => {
  socket.emit('host:reset', { code: state.roomCode, token: state.hostToken });
});

renderCars();

const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) {
  showScreen('playerScreen');
  $('#roomInput').value = urlRoom.toUpperCase();
}

if (!urlRoom && !resumeHost(getSavedHost())) {
  resumePlayer(getSavedPlayer());
}
