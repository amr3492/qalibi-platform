// Build step: restores public/ and templates.json from bundle.json (generated from the real source tree).
const fs=require("fs"),path=require("path");
const files=JSON.parse(fs.readFileSync(path.join(__dirname,"bundle.json"),"utf8"));
for(const[rel,b64]of Object.entries(files)){const fp=path.join(__dirname,rel);fs.mkdirSync(path.dirname(fp),{recursive:true});fs.writeFileSync(fp,Buffer.from(b64,"base64"))}
console.log("unbundled",Object.keys(files).length,"files");
