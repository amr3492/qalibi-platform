// Build step: restores public/ and templates.json from bundle parts (generated from the real source tree).
// The bundle JSON is split into bundle.partNN files for web commits; part boundaries may add newlines, so strip all of them (the bundle is single-line JSON of base64 values, which contain none).
const fs=require("fs"),path=require("path");
const parts=fs.readdirSync(__dirname).filter(f=>/^bundle\.part\d+$/.test(f)).sort();
if(!parts.length) throw new Error("no bundle parts found");
const raw=parts.map(p=>fs.readFileSync(path.join(__dirname,p),"utf8")).join("").replace(/\n/g,"");
const files=JSON.parse(raw);
for(const[rel,b64]of Object.entries(files)){const fp=path.join(__dirname,rel);fs.mkdirSync(path.dirname(fp),{recursive:true});fs.writeFileSync(fp,Buffer.from(b64,"base64"))}
console.log("unbundled",Object.keys(files).length,"files from",parts.length,"parts");
