import katex from './vendor/katex-0.19.4.js';

const MAX_LATEX=20000;
const escape=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));

export function unwrapEquation(value,display=false) {
  const raw=String(value??'').trim();
  if(raw.startsWith('\\[')&&raw.endsWith('\\]'))return {source:raw.slice(2,-2).trim(),display:true};
  if(raw.startsWith('\\(')&&raw.endsWith('\\)'))return {source:raw.slice(2,-2).trim(),display:false};
  return {source:raw,display:Boolean(display)};
}

export function renderMathML(source,display=false) {
  source=String(source??'');
  if(!source.trim())throw new Error('Enter an equation.');
  if(source.length>MAX_LATEX)throw new Error('An equation may contain up to 20,000 characters.');
  return katex.renderToString(source,{displayMode:Boolean(display),output:'mathml',trust:false,
    throwOnError:true,maxExpand:1000,maxSize:25,strict:'ignore'});
}

// Drafts retain source only. Render it afresh for either editing or publication;
// never accept a supplied MathML tree as trusted markup.
export function equationMarkup(source,display=false,{editing=false,published=false,render=false}={}) {
  const attrs=`data-math-source="${escape(source)}" data-math-display="${display?'display':'inline'}"`;
  if(!editing&&!published&&!render)return `<span ${attrs}>${escape(source)}</span>`;
  const classes=`writer-equation ${display?'equation-display':'equation-inline'}`;
  let html;
  try {html=renderMathML(source,display);}
  catch(error) {
    if(published||render&&!editing)throw new Error(`Invalid equation: ${error.message}`);
    return `<span class="${classes} equation-error" ${attrs} contenteditable="false" tabindex="0" role="button" aria-label="Edit invalid equation">${escape(source)}</span>`;
  }
  return editing
    ? `<span class="${classes}" ${attrs} contenteditable="false" tabindex="0" role="button" aria-label="Edit equation">${html}</span>`
    : `<span class="${classes}">${html}</span>`;
}

export function mathTokens(text) {
  const source=String(text??'');
  const tokens=[];let offset=0;
  // Backslash-delimited equations may contain whitespace and TeX line breaks.
  for(const match of source.matchAll(/(?<!\\)\\\[([\s\S]*?)(?<!\\)\\\]|(?<!\\)\\\(([\s\S]*?)(?<!\\)\\\)/g)) {
    if(match.index>offset)tokens.push({text:source.slice(offset,match.index)});
    tokens.push({source:(match[1]??match[2]).trim(),display:match[1]!==undefined,raw:match[0]});
    offset=match.index+match[0].length;
  }
  if(offset<source.length)tokens.push({text:source.slice(offset)});
  return tokens;
}

export function inUnclosedEquation(text) {
  const delimiters=[...String(text).matchAll(/(?<!\\)\\([\[\]()])/g)];
  const last=delimiters.at(-1)?.[1];
  return last==='['||last==='(';
}

function elementFor(node){return node?.nodeType===1?node:node?.parentElement;}
function proseBlock(node,root) {
  const block=elementFor(node)?.closest('p,h2,h3,.verse-line');
  return block&&root.contains(block)?block:null;
}

// Map the source characters immediately before the caret to the real DOM
// positions. Cross adjacent prose paragraphs, but never cross an inline
// noneditable atom, another document object, or a verse line.
export function equationBeforeCaret(root,caret) {
  if(!caret?.collapsed||!root.contains(caret.startContainer))return null;
  const block=proseBlock(caret.startContainer,root);
  let nodes=[block||root];
  if(block?.parentElement===root&&root.id==='editorBody'&&block.matches('p,h2,h3')) {
    let size=block.textContent.length;
    for(let previous=block.previousElementSibling;previous?.matches('p,h2,h3')&&size<=MAX_LATEX+8;previous=previous.previousElementSibling) {
      nodes.unshift(previous);size+=previous.textContent.length+1;
    }
  }
  let text='',pieces=[],stopped=false;
  function reset(){text='';pieces=[];}
  function add(value,node=null) {
    if(node&&value)pieces.push({start:text.length,length:value.length,node});
    text+=value;
  }
  function walk(node) {
    if(stopped)return;
    if(node.nodeType===3) {
      const end=node===caret.startContainer?caret.startOffset:node.length;
      add(node.data.slice(0,end),node);
      if(node===caret.startContainer)stopped=true;
      return;
    }
    if(node.nodeType!==1)return;
    if(node!==root&&node.getAttribute('contenteditable')==='false'){reset();return;}
    if(node.tagName==='BR'){add('\n');return;}
    const atCaret=node===caret.startContainer;
    const children=[...node.childNodes];
    const count=atCaret?caret.startOffset:children.length;
    for(let i=0;i<count&&!stopped;i++) {
      const child=children[i];
      if(i&&child.nodeType===1&&child.matches('p,div,h2,h3'))add('\n');
      walk(child);
    }
    if(atCaret)stopped=true;
  }
  for(const [i,node] of nodes.entries()) {
    if(i)add('\n');walk(node);if(stopped)break;
  }
  if(!stopped||text.length<4||!(/\\[\])]/.test(text.slice(-2))))return null;
  const matches=[...text.matchAll(/(?<!\\)\\([\[\]()])/g)];
  const close=matches.at(-1);
  if(!close||close.index!==text.length-2||![')',']'].includes(close[1]))return null;
  const open=matches.at(-2);
  if(!open||open[1]!== (close[1]===']'?'[':'('))return null;
  const piece=pieces.find(p=>open.index>=p.start&&open.index<p.start+p.length);
  if(!piece)return null;
  const range=caret.cloneRange();range.setStart(piece.node,open.index-piece.start);
  return {range,source:text.slice(open.index+2,close.index).trim(),display:close[1]===']'};
}
