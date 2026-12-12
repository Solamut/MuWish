'use strict';
const fs = require('node:fs');
const table = Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0);
  return n>>>0;
});
function crc32(bytes) {
  let n=0xffffffff;
  for(const b of bytes) n=(n>>>8)^table[(n^b)&255];
  return (n^0xffffffff)>>>0;
}
// All entries use the ZIP "stored" method. Read only one entry into memory at once.
function writeZip(dest,entries) {
  const fd=fs.openSync(dest,'wx'), directory=[];
  let offset=0;
  function write(buf) {
    let at=0;
    while(at<buf.length) at+=fs.writeSync(fd,buf,at,buf.length-at);
    offset+=buf.length;
  }
  try {
    for(const entry of entries) {
      const data=entry.data ?? fs.readFileSync(entry.path), name=Buffer.from(entry.name);
      const h=Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20,4); h.writeUInt16LE(0x0800,6);
      h.writeUInt32LE(crc32(data),14); h.writeUInt32LE(data.length,18); h.writeUInt32LE(data.length,22); h.writeUInt16LE(name.length,26);
      const c=Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20,4); h.copy(c,6,4,28); c.writeUInt32LE(offset,42);
      directory.push(Buffer.concat([c,name]));
      write(h); write(name); write(data);
    }
    const start=offset;
    for(const c of directory) write(c);
    const end=Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length,8); end.writeUInt16LE(entries.length,10);
    end.writeUInt32LE(offset-start,12); end.writeUInt32LE(start,16); write(end);
    fs.fsyncSync(fd);
  } finally {fs.closeSync(fd);}
}
function readZip(file,accept) {
  const fd=fs.openSync(file,'r'), size=fs.fstatSync(fd).size;
  function read(offset,n) {
    if(offset<0 || n<0 || offset+n>size || n>64*1024*1024) throw Error('ZIP 大小異常');
    const buf=Buffer.alloc(n);
    if(fs.readSync(fd,buf,0,n,offset)!==n) throw Error('ZIP 讀取中斷');
    return buf;
  }
  try {
    const end=read(size-22,22);
    if(end.readUInt32LE()!==0x06054b50 || end.readUInt16LE(20)!==0) throw Error('僅支援本插件的備份格式');
    const count=end.readUInt16LE(10), names=new Set();
    let pos=end.readUInt32LE(16);
    if(pos+end.readUInt32LE(12)!==size-22) throw Error('ZIP 目錄錯誤');
    for(let i=0;i<count;i++) {
      const c=read(pos,46), len=c.readUInt16LE(28), extra=c.readUInt16LE(30), comment=c.readUInt16LE(32);
      if(c.readUInt32LE()!==0x02014b50 || c.readUInt16LE(10)!==0 || c.readUInt16LE(8)!==0x800) throw Error('ZIP 格式錯誤');
      const name=read(pos+46,len).toString(), off=c.readUInt32LE(42), h=read(off,30);
      if(names.has(name) || h.readUInt32LE()!==0x04034b50 || !read(off+30,h.readUInt16LE(26)).equals(Buffer.from(name))) throw Error('ZIP 項目錯誤');
      names.add(name);
      const data=read(off+30+h.readUInt16LE(26)+h.readUInt16LE(28),c.readUInt32LE(20));
      if(data.length!==c.readUInt32LE(24) || crc32(data)!==c.readUInt32LE(16)) throw Error('ZIP 校驗失敗');
      accept(name,data);
      pos+=46+len+extra+comment;
    }
    if(pos!==size-22) throw Error('ZIP 目錄長度錯誤');
  } finally {fs.closeSync(fd);}
}
module.exports={crc32,writeZip,readZip};

