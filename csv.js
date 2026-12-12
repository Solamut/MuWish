'use strict';
const {maxCSVBytes}=require('./api');

function parseCSV(source, existing = []) {
  if (typeof source !== 'string' || Buffer.byteLength(source)>maxCSVBytes)
    throw Object.assign(Error('CSV 上限為 700 KiB，請分批匯入'),{code:400});
  source = source.replace(/^\uFEFF/, '');
  const records = [], errors = [], rows = [];
  let record = [], value = '', quoted = false, closed = false, invalid = '';
  function endRecord(){
    records.push({cells:[...record,value],invalid});
    record=[];value='';quoted=false;closed=false;invalid='';
  }
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if(invalid && c!=='\n' && c!=='\r')continue;
    if (quoted) {
      if (c !== '"') value += c;
      else if (source[i + 1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === ',') {
      record.push(value); value = ''; closed = false;
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      endRecord();
    } else if (c === '"' && !value && !closed) quoted = true;
    else {
      if (closed || c === '"') invalid='引號位置有誤';
      else value += c;
    }
  }
  if (quoted) invalid='引號未關閉';
  if (invalid || value || record.length || closed) endRecord();
  const header=records.shift();
  if(header?.invalid)return {rows,errors:['標題列'+header.invalid]};
  const headers = (header?.cells || []).map(s => s.trim().toLowerCase());
  const aliases = {nickname: '暱稱', wish: '願望', hidden: '隱藏'};
  const column = key => headers.findIndex(h => h === key || h === aliases[key]);
  if (column('nickname') < 0 || column('wish') < 0) errors.push('需要暱稱及願望欄位');
  if (new Set(headers).size !== headers.length) errors.push('欄位名稱重複');
  if (errors.length) return {rows, errors};
  const seen = new Set(existing.filter(w => !w.deleted).map(w => JSON.stringify([w.nickname, w.wishText])));
  for (const [i, {cells,invalid}] of records.entries()) {
    if(invalid){errors.push('第 '+(i+2)+' 筆'+invalid);continue;}
    if (cells.every(c => !c.trim())) continue;
    const get = k => (cells[column(k)] || '').trim();
    const nickname = get('nickname'), wishText = get('wish');
    const flags = [];
    if (!nickname || !wishText || cells.length > headers.length) {
      errors.push('第 ' + (i + 2) + ' 列缺值或欄數不符'); continue;
    }
    const value = get('hidden').toLowerCase();
    if (!['','0','no','1','yes'].includes(value)) {
      errors.push('第 ' + (i + 2) + ' 列隱藏欄請填 1、yes、0 或 no'); continue;
    }
    if ([...nickname].length > 12 || [...wishText].length > 20) flags.push('超長');
    const key = JSON.stringify([nickname, wishText]);
    if (seen.has(key)) flags.push('相同投稿');
    seen.add(key);
    rows.push({nickname, wishText, hidden: value === '1' || value === 'yes', flags});
  }
  if (!rows.length && !errors.length) errors.push('沒有投稿');
  return {rows, errors};
}

function wishesCSV(wishes) {
  const quote = s => '"' + String(s).replace(/"/g, '""') + '"';
  return '\uFEFF' + [['nickname','wish','hidden'],
    ...wishes.filter(w => !w.deleted).map(w => [w.nickname,w.wishText,w.hidden ? 1 : 0])]
    .map(row => row.map(quote).join(',')).join('\r\n');
}
module.exports = {parseCSV, wishesCSV};

