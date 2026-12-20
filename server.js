const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const crypto = require('crypto');
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false } });
app.use(express.static('public'));
const rooms = new Map();
const MAX_PLAYERS = 150;
const CARS = ['🚗','🏎️','🚕','🚙','🚘','🚓','🚐','🛻','🚑','🚒','🚚','🚛','🚌','🚜','🏍️','🛵'];
const code = () => crypto.randomBytes(3).toString('hex').slice(0, 4).toUpperCase();
function publicState(room) {
  return {
    code: room.code,
    phase: room.phase,
    countdownAt: room.countdownAt,
    winner: room.winner,
    raceTimeMs: room.startedAt && room.finishedAt ? room.finishedAt - room.startedAt : null,
    players: [...room.players.values()].map(p => ({
      id: p.id,
      name: p.name,
      car: p.car,
      position: p.position,
      connected: p.connected,
      rank: p.rank,
      moving: room.phase === 'running' && p.connected && p.volume >= .06
    }))
  };
}
function emit(room) { io.to(room.code).emit('state', publicState(room)); }
function getRoom(key) { return rooms.get(String(key||'').toUpperCase()); }
app.get('/api/room/:code', (req,res)=> { const room=getRoom(req.params.code); res.json(room?{exists:true,phase:room.phase,players:room.players.size}:{exists:false}); });
app.get('/api/qr/:code', async(req,res)=>{
  const room=getRoom(req.params.code);
  if(!room) return res.status(404).send('Room not found');
  const url=`${req.protocol}://${req.get('host')}/?room=${room.code}`;
  res.type('png').send(await QRCode.toBuffer(url,{width:320,margin:1,color:{dark:'#160d28',light:'#ffffff'}}));
});
io.on('connection', socket=>{
  socket.on('host:create', (reply=()=>{})=>{
    let key; do { key=code(); } while(rooms.has(key));
    const token=crypto.randomBytes(24).toString('hex');
    const room={code:key,token,host:socket.id,phase:'lobby',countdownAt:null,startedAt:null,finishedAt:null,winner:null,players:new Map(),nextRank:1};
    rooms.set(key,room); socket.join(key); socket.data.host=key;
    reply({ok:true,code:key,token,state:publicState(room)}); emit(room);
  });
  socket.on('host:resume', ({code:key,token},reply=()=>{})=>{
    const room=getRoom(key); if(!room||room.token!==token) return reply({ok:false,error:'Комната недоступна'});
    room.host=socket.id; socket.data.host=room.code; socket.join(room.code);
    reply({ok:true,state:publicState(room)}); emit(room);
  });
  socket.on('player:join', ({code:key,name,car},reply=()=>{})=>{
    const room=getRoom(key);
    if(!room) return reply({ok:false,error:'Комната не найдена'});
    if(room.phase!=='lobby'&&room.phase!=='finished') return reply({ok:false,error:'Гонка уже идёт'});
    if(room.players.size>=MAX_PLAYERS) return reply({ok:false,error:'Комната заполнена'});
    name=String(name||'').trim().slice(0,24);
    if(!name) return reply({ok:false,error:'Введите имя'});
    if(!CARS.includes(car)) car=CARS[0];
    const id=crypto.randomUUID();
    const player={id,name,car,position:0,volume:0,connected:true,rank:null,lastVolumeAt:0};
    room.players.set(id,player); socket.data.player={room:room.code,id}; socket.join(room.code);
    reply({ok:true,id,state:publicState(room)}); emit(room);
  });
  socket.on('player:resume', ({code:key,id},reply=()=>{})=>{
    const room=getRoom(key),p=room?.players.get(id);
    if(!p) return reply({ok:false,error:'Подключение устарело'});
    p.connected=true; socket.data.player={room:room.code,id}; socket.join(room.code);
    reply({ok:true,state:publicState(room)}); emit(room);
  });
  socket.on('player:volume', value=>{
    const data=socket.data.player,room=getRoom(data?.room),p=room?.players.get(data?.id);
    if(!p||!p.connected||room.phase!=='running') return;
    const now=Date.now(); if(now-p.lastVolumeAt<70) return;
    p.lastVolumeAt=now; p.volume=Number.isFinite(value)?Math.max(0,Math.min(1,value)):0;
  });
  socket.on('host:start', ({code:key,token},reply=()=>{})=>{
    const room=getRoom(key);
    if(!room||room.token!==token) return reply({ok:false,error:'Нет доступа'});
    if(room.phase==='running'||room.phase==='countdown') return reply({ok:false,error:'Уже запущено'});
    if(![...room.players.values()].some(p=>p.connected)) return reply({ok:false,error:'Нет игроков'});
    room.phase='countdown'; room.countdownAt=Date.now()+3000; room.startedAt=null; room.finishedAt=null; room.winner=null; room.nextRank=1;
    for(const p of room.players.values()){p.position=0;p.rank=null;p.volume=0;}
    emit(room); reply({ok:true});
  });
  socket.on('host:reset', ({code:key,token},reply=()=>{})=>{
    const room=getRoom(key);
    if(!room||room.token!==token) return reply({ok:false,error:'Нет доступа'});
    room.phase='lobby';
    room.countdownAt=null;
    room.startedAt=null;
    room.finishedAt=null;
    room.winner=null;
    room.nextRank=1;
    for(const p of room.players.values()){
      p.position=0;
      p.rank=null;
      p.volume=0;
      p.lastVolumeAt=0;
    }
    emit(room);
    reply({ok:true});
  });
  socket.on('host:remove', ({code:key,token,id},reply=()=>{})=>{
    const room=getRoom(key);if(!room||room.token!==token) return reply({ok:false});
    room.players.delete(id); emit(room);reply({ok:true});
  });
  socket.on('disconnect',()=>{
    const data=socket.data.player,room=getRoom(data?.room),p=room?.players.get(data?.id);
    if(p){p.connected=false;p.volume=0;emit(room);}
  });
});
let lastTick=Date.now(), lastEmit=0;
setInterval(()=>{
  const now=Date.now(),dt=Math.min(.15,(now-lastTick)/1000);lastTick=now;
  for(const room of rooms.values()){
    if(room.phase==='finished') continue;
    if(room.phase==='countdown'&&now>=room.countdownAt){room.phase='running';room.startedAt=now;emit(room);}
    if(room.phase!=='running') continue;
    for(const p of room.players.values()){
      if(p.rank||!p.connected) continue;
      if(now-p.lastVolumeAt>600) p.volume=0;
      // Full track takes ~27-95s depending on vocal intensity.
      const speed=p.volume<.06?0:(1.0+9.0*Math.pow(p.volume,1.4))/2.7;
      p.position=Math.min(100,p.position+speed*dt);
      if(p.position>=100){
        p.rank=room.nextRank++;
        if(!room.winner){
          room.winner=p.id;
          room.finishedAt=now;
          room.phase='finished';
          break;
        }
      }
    }
    if(room.phase==='finished'){
      emit(room);
      continue;
    }
    if(now-lastEmit>=100) emit(room);
  }
  if(now-lastEmit>=100) lastEmit=now;
},50);
server.listen(process.env.PORT||3000,'0.0.0.0',()=>console.log('Race server ready'));
