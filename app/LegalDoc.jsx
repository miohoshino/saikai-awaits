// 利用規約・プライバシーポリシー (SPEC v0.5 3-1): readable without signing in.
// The text lives in docs/*.md so there is one place to edit it; this reads it when the site is built
// and turns the small part of Markdown it uses (headings, lists, tables, **bold**) into a page.
import fs from "node:fs";
import path from "node:path";
import Link from "next/link";

function inline(text,key){
  return text.split(/(\*\*[^*]+\*\*)/).map((part,i)=>part.startsWith("**")&&part.endsWith("**")
    ? <b key={`${key}-${i}`}>{part.slice(2,-2)}</b>
    : part);
}

function parse(md){
  // Skip the note for the operator above the first "---" (it is not part of the published text).
  const lines=md.replace(/\r/g,"").split("\n");
  const start=lines.indexOf("---");
  const body=start>=0?lines.slice(start+1):lines;
  const out=[]; let i=0, k=0;
  while(i<body.length){
    const line=body[i];
    if(!line.trim()||line.trim()==="---"){i++;continue;}
    let m;
    if((m=line.match(/^(#{1,3}) (.*)$/))){
      const Tag=`h${m[1].length}`; out.push(<Tag key={k++}>{inline(m[2],k)}</Tag>); i++; continue;
    }
    if(line.trimStart().startsWith("|")){
      const rows=[];
      while(i<body.length&&body[i].trimStart().startsWith("|")){rows.push(body[i].trim());i++;}
      const cells=r=>r.replace(/^\||\|$/g,"").split("|").map(c=>c.trim());
      const [head,,...rest]=rows;
      out.push(<div className="legalTable" key={k++}><table>
        <thead><tr>{cells(head).map((c,j)=><th key={j}>{inline(c,j)}</th>)}</tr></thead>
        <tbody>{rest.map((r,ri)=><tr key={ri}>{cells(r).map((c,j)=><td key={j}>{inline(c,j)}</td>)}</tr>)}</tbody>
      </table></div>);
      continue;
    }
    if(/^\s*(- |\d+\. )/.test(line)){
      // A list, with items indented by two spaces as a nested list.
      const items=[];
      while(i<body.length&&/^\s*(- |\d+\. )/.test(body[i])){
        const nested=/^\s{2,}/.test(body[i]);
        const text=body[i].replace(/^\s*(- |\d+\. )/,"");
        if(nested&&items.length) items[items.length-1].children.push(text);
        else items.push({text,children:[],ordered:/^\d+\. /.test(body[i])});
        i++;
      }
      const List=items[0].ordered?"ol":"ul";
      out.push(<List key={k++}>{items.map((it,j)=><li key={j}>{inline(it.text,j)}
        {it.children.length>0&&<ul>{it.children.map((c,ci)=><li key={ci}>{inline(c,ci)}</li>)}</ul>}
      </li>)}</List>);
      continue;
    }
    const para=[];
    while(i<body.length&&body[i].trim()&&!/^(#|\s*\||\s*- |\s*\d+\. |---)/.test(body[i])){para.push(body[i]);i++;}
    out.push(<p key={k++}>{para.map((t,j)=><span key={j}>{j>0&&<br/>}{inline(t,j)}</span>)}</p>);
  }
  return out;
}

export default function LegalDoc({file,title}){
  const md=fs.readFileSync(path.join(process.cwd(),"docs",file),"utf8");
  return <main className="legalPage">
    <nav className="legalNav"><Link href="/">‹ SAIKAI AWAITS にもどる</Link></nav>
    <article className="legalBody"><h1>{title}</h1>{parse(md)}</article>
    <nav className="legalNav legalLinks"><Link href="/terms">利用規約</Link><Link href="/privacy">プライバシーポリシー</Link></nav>
  </main>;
}
