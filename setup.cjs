'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const random=()=>crypto.randomBytes(32).toString('hex');
const users=Object.fromEntries(['admin','sales','accounts','cutting','inventory'].map(role=>[role,{role,token:random()}]));
fs.writeFileSync('.env.local','MODE=simulation\nHOST=127.0.0.1\nPORT=8080\nDB_PATH=montlino.sqlite\nWEBHOOK_SECRET='+random()+'\nMONTLINO_USERS_JSON='+JSON.stringify(users)+'\n',{flag:'wx',mode:0o600});
console.log('Private .env.local created. Never upload or share it. Run node --env-file=.env.local server.cjs');
