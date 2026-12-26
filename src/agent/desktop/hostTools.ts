/**
 * [INPUT]:  A conversation and the files of the server.
 * [OUTPUT]: The tools with which its agent works on the user's own computer. The work is done by `ext/beatrice-native`
 *           (`host.rs`); files go to the server and come from it here.
 * [POS]:    `src/agent/desktop/`. Upstream: `mcp-integrations/{host-exec,host-transfer}.ts`. The descriptions are upstream's.
 */
import { HostTools } from "beatrice-native";
import { done, failed, flag, integer, text, type ToolDefinition, type ToolServer } from "./toolServer";
import { messageOf } from "../../utils/errors";

export const HOST_SERVER = "beatrice_host";

/** Both ends hold the whole file in memory. */
const MAX_TRANSFER_BYTES = 100 * 1024 * 1024;

const HERE = "路径是**用户本机**的绝对路径,与你工作区的路径互不相通;不知道就先用 host_exec 查。";
const THERE =
  "serverPath 是会话所在 Server 上的路径:绝对路径不限工作区,你账号在 Server 上能读写的位置都行" +
  "(和你自己在 Bash 里 cp 能碰到的范围一致;Server 的 /tmp、/var/tmp 是每个进程私有的,不能用);" +
  "相对路径按当前会话的工作区解析。二进制安全,单个文件最大 100 MB,不要改用 base64 拼命令。";

const TOOLS: readonly ToolDefinition[] = [
  {
    name: "host_exec",
    description:
      "在**用户本人的这台电脑**上执行一条命令并返回 {stdout, stderr, exitCode}。" +
      "注意:这台机器与你自己所在的机器不是同一台 —— 你的 Bash 工具跑在会话所在的服务器上,本工具跑在用户面前那台桌面(通常是 Windows)。" +
      "两边的文件路径互不相通,不要把工作区路径当作 cwd 传进来;需要知道本机路径就先用本工具查(如 `cd`、`pwd`)。" +
      "exitCode 非 0 会如实返回(不算工具错误),由你判断语义。" +
      "**命令跑在这台机器的一条常驻外壳里,状态在多次调用之间保留**:`cd` 换的目录、`$env:` / `export` 设的变量、激活的虚拟环境都对后续命令有效,不需要每条都写全路径。" +
      "只有默认外壳常驻:shell:\"gitbash\" 和 detached:true 每次都是新开的一次性进程,不继承上次的目录和变量,要在哪个目录跑就每次传 cwd,或在同一条命令里 `cd X && ...`。" +
      "同一会话的命令按调用顺序串行执行(和你的 Bash 工具一样),要并行就自己转后台。" +
      "超时会重置这条外壳(工作目录和已设变量随之丢失);空闲超过 5 分钟也会被回收;命令里写 `exit` 也会结束它。" +
      "结果带 `shellReset: true` 时就是这种情况:之前的 `cd`、设的变量、激活的环境都已失效,需要的话先重新设置再继续。" +
      "**默认外壳是 PowerShell**(Windows 上 pwsh 优先、退回 Windows PowerShell;非 Windows 是 /bin/sh),所以别默认写 cmd 语法(`%VAR%`、`set X=1 &&`、`dir /b`);" +
      "真要 cmd 就在命令里写 `cmd /c ...`。命令是 bash 语法(`VAR=1 cmd`、`&&` 串管道等)时传 shell:\"gitbash\"。结果里的 shell 字段是这次实际用的外壳。" +
      "默认超时 60s(可调,上限 540s);超过上限的任务不要靠调大 timeoutMs 硬等,改后台跑:把输出重定向到一个**绝对路径**的日志文件并加 detached:true," +
      "例如 `npm run build > C:\\Temp\\build.log 2>&1`,拿到 {pid} 后用 host_read 看日志、`Get-Process -Id <pid> -ErrorAction SilentlyContinue` 判是否还在跑、" +
      "`taskkill /PID <pid> /T /F` 停(非 Windows 对应 `ps -p` / `kill`)。host_read 不展开 $env:TEMP 这类变量,所以日志路径要写死。",
    inputSchema: {
      type: "object",
      properties: {
        command: text("要在用户本机 shell 里执行的命令(原样传入)", { minLength: 1 }),
        cwd: text("用户本机的工作目录(绝对路径)。省略时默认外壳沿用上一条命令留下的目录;gitbash / detached 用桌面进程当前目录。"),
        timeoutMs: integer("超时毫秒数,默认 60000", { minimum: 1, maximum: 540_000 }),
        input: text("写入命令 stdin 的内容(可选)"),
        shell: text(
          "外壳。default = Windows 上 PowerShell / 其它平台 /bin/sh;gitbash = Git Bash(自动找到 Git\\bin\\bash.exe,它不在 PATH 上)。没装 Git Bash 会报错而不是静默换一个 —— 换了你写的语法就错了。",
          { enum: ["default", "gitbash"] },
        ),
        detached: flag(
          "脱离桌面进程树后台执行,立刻返回 {pid} 而不等结果、不回收输出。两种场景开:命令会杀掉桌面进程自身(例如重启 Beatrice 客户端),或任务跑得比超时上限还长(此时必须自己把输出重定向到日志文件,再用 host_read 看)。其余情况一律不要开,否则你拿不到任何输出。",
        ),
      },
      required: ["command"],
    },
  },
  {
    name: "host_read",
    description:
      "读**用户本机**的文本文件,返回 {content, size, truncated}。二进制文件会报错而不是返回乱码;超长内容按 maxChars 截断(truncated=true)。" +
      "offset / limit 按行切片(和你的 Read 工具一样):只要某个函数附近几十行时,不要整文件读回来再自己找;传了切片会额外返回 {startLine, totalLines}。" +
      HERE,
    inputSchema: {
      type: "object",
      properties: {
        path: text("用户本机文件的绝对路径", { minLength: 1 }),
        maxChars: integer("返回的最大字符数,默认(也是上限)32000", { minimum: 1 }),
        offset: integer("从第几行开始读(1 起)", { minimum: 1 }),
        limit: integer("最多读多少行", { minimum: 1 }),
      },
      required: ["path"],
    },
  },
  {
    name: "host_write",
    description:
      "把内容整体写入**用户本机**的文件(先写临时文件再 rename,不会留下半截文件)。会覆盖原有内容;只改其中一段用 host_edit。父目录不存在会自动创建。" +
      "**覆盖已存在的文件前必须先 host_read 过它**:没读过、或读过之后文件又被改动,都会被拒绝 —— 这是用户自己的电脑,另一个写者可能是他本人或正在跑的程序。新建文件不受此限制。" +
      HERE,
    inputSchema: {
      type: "object",
      properties: { path: text("用户本机文件的绝对路径", { minLength: 1 }), content: text("写入的完整内容(UTF-8)") },
      required: ["path", "content"],
    },
  },
  {
    name: "host_edit",
    description:
      "把**用户本机**文件里的 oldString 精确替换成 newString(读-替换-写,无需处理 shell 转义)。" +
      "oldString 默认必须唯一出现,否则报错并告知实际出现次数 —— 不唯一时带上更多上下文,或确认要全改时开 replaceAll;不要退回用 host_exec 拼 sed / PowerShell。" +
      "**同一个文件要改多处时用 edits 一次传完**:每处单独一轮读-改-写是纯浪费,而且中途失败会留下改了一半的文件。edits 按顺序应用,任一处匹配失败则整批放弃、文件保持原样。" +
      HERE,
    inputSchema: {
      type: "object",
      properties: {
        path: text("用户本机文件的绝对路径", { minLength: 1 }),
        oldString: text("要被替换的原文(单处改动时用;与 edits 二选一)", { minLength: 1 }),
        newString: text("替换成的新文本(与 oldString 配对)"),
        replaceAll: flag("替换全部出现处,而不是要求唯一"),
        edits: {
          type: "array",
          description: "同一文件的多处改动,按顺序应用(与 oldString/newString 二选一)",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              oldString: text("要被替换的原文", { minLength: 1 }),
              newString: text("替换成的新文本"),
              replaceAll: flag("这一处是否替换全部出现"),
            },
            required: ["oldString", "newString"],
          },
        },
      },
      required: ["path"],
    },
  },
  {
    name: "host_list",
    description:
      "列出**用户本机**一个目录的内容,返回 {entries:[{name,type,size,mtime}]}(mtime 为秒)。type 为 file/dir/link,符号链接按它指向的东西算。" +
      "按文件名找文件用 host_glob,不要用 host_exec 跑 dir / ls 再自己解析。" +
      HERE,
    inputSchema: { type: "object", properties: { path: text("要列出的目录的绝对路径", { minLength: 1 }) }, required: ["path"] },
  },
  {
    name: "host_glob",
    description:
      "在**用户本机**按文件名找文件(你的 Glob 工具在这台机器上的位置)。从 path 往下走,只回匹配 pattern 的文件相对路径;跳过 .git / node_modules 等重目录与点目录。" +
      "模式支持 `*`(不跨目录)、`**`(跨任意层,含零层)、`?`;不含 `/` 的模式按文件名匹配,在任意深度都生效(如 `*.ts`)。按文件内容找用 host_grep,看一层目录用 host_list。" +
      HERE,
    inputSchema: {
      type: "object",
      properties: {
        path: text("起始目录的绝对路径", { minLength: 1 }),
        pattern: text("如 `*.ts`、`**/*.test.ts`、`src/**/*.py`", { minLength: 1 }),
        cap: integer("最多返回多少个文件,默认 500", { minimum: 1, maximum: 2000 }),
        maxDepth: integer("最大目录深度,默认 12", { minimum: 1, maximum: 12 }),
      },
      required: ["path", "pattern"],
    },
  },
  {
    name: "host_grep",
    description:
      "在**用户本机**按内容搜文件(你的 Grep 工具在这台机器上的位置)。跳过 .git / node_modules 等重目录、点目录、二进制文件与超大文件。" +
      "outputMode 选 content(默认,\"路径:行号:内容\")/ files_with_matches(只要文件名,先摸清范围时用)/ count(每个文件命中几条);" +
      "before / after 带上下文行,别再为了看上下文补一次 host_read;glob 限定文件、caseInsensitive 忽略大小写、fixedStrings 把 pattern 当字面量而不是正则。不要退回用 host_exec 拼 findstr / Select-String。" +
      HERE,
    inputSchema: {
      type: "object",
      properties: {
        path: text("搜索起始目录的绝对路径", { minLength: 1 }),
        pattern: text("正则(默认)或字面量(开 fixedStrings)", { minLength: 1 }),
        maxMatches: integer("最多返回多少条,默认 200", { minimum: 1, maximum: 2000 }),
        outputMode: text("返回形态,默认 content", { enum: ["content", "files_with_matches", "count"] }),
        before: integer("每条匹配前几行上下文(仅 content)", { minimum: 0, maximum: 20 }),
        after: integer("每条匹配后几行上下文(仅 content)", { minimum: 0, maximum: 20 }),
        caseInsensitive: flag("忽略大小写"),
        fixedStrings: flag("把 pattern 当字面量,不当正则"),
        glob: text("只搜匹配该 glob 的文件,如 `*.ts`"),
        maxDepth: integer("最大目录深度,默认 12", { minimum: 1, maximum: 12 }),
      },
      required: ["path", "pattern"],
    },
  },
  {
    name: "host_download",
    description: "把**用户本机**的一个文件传到会话所在的 Server 上。Server 上已有同名文件时默认拒绝,确认要覆盖就传 overwrite:true。" + THERE + HERE,
    inputSchema: {
      type: "object",
      properties: {
        hostPath: text("用户本机源文件的绝对路径", { minLength: 1 }),
        serverPath: text("Server 上的目标路径(绝对路径,或相对当前工作区)", { minLength: 1 }),
        overwrite: flag("Server 上目标已存在时是否覆盖,默认 false"),
      },
      required: ["hostPath", "serverPath"],
    },
  },
  {
    name: "host_upload",
    description:
      "把会话所在 Server 上的一个文件传到**用户本机**(先写临时文件再 rename,不会留下半截文件)。父目录不存在会自动创建。" +
      "本机目标已存在时,要么本会话 host_read 过它且之后没被改动,要么显式传 overwrite:true,否则拒绝。" +
      THERE +
      HERE,
    inputSchema: {
      type: "object",
      properties: {
        serverPath: text("Server 上的源文件路径(绝对路径,或相对当前工作区)", { minLength: 1 }),
        hostPath: text("用户本机目标文件的绝对路径", { minLength: 1 }),
        overwrite: flag("本机目标已存在时直接覆盖,默认 false"),
      },
      required: ["serverPath", "hostPath"],
    },
  },
];

export interface ServerFiles {
  /** Refuses to replace a file unless told to. */
  put(path: string, bytes: Uint8Array, overwrite: boolean): Promise<{ path: string; size: number }>;
  get(path: string, maxBytes: number): Promise<Uint8Array>;
}

/** `cwd` is the working directory on the server, against which paths that are not absolute are read. */
export function serverPathOf(path: string, cwd: string): string {
  const clean = path.trim().replace(/\\/g, "/");
  return clean.startsWith("/") ? clean : `${cwd.replace(/\/+$/, "")}/${clean.replace(/^(?:\.\/)+/, "")}`;
}

export function hostToolServer(session: string, cwd: string, files: ServerFiles): ToolServer {
  async function call(name: string, input: Record<string, unknown>) {
    const [hostPath, overwrite] = [String(input.hostPath ?? ""), input.overwrite === true];
    if (name === "host_download") {
      const bytes = await HostTools.readBytes(hostPath, MAX_TRANSFER_BYTES);
      const { path, size } = await files.put(serverPathOf(String(input.serverPath ?? ""), cwd), bytes, overwrite);
      return done({ hostPath, serverPath: path, bytes: size });
    }
    if (name === "host_upload") {
      const blocked = overwrite ? null : await HostTools.writeBlocked(session, hostPath);
      if (blocked) return failed(`${blocked}确认要覆盖就传 overwrite: true。`);
      const serverPath = serverPathOf(String(input.serverPath ?? ""), cwd);
      const bytes = await files.get(serverPath, MAX_TRANSFER_BYTES);
      await HostTools.writeBytes(session, hostPath, bytes);
      return done({ serverPath, hostPath, bytes: bytes.byteLength });
    }
    const answer = await HostTools.callJson(session, name, JSON.stringify(input));
    const ok = (JSON.parse(answer) as { ok?: boolean }).ok === true;
    return { content: [{ type: "text" as const, text: answer }], ...(ok ? {} : { isError: true as const }) };
  }
  return {
    tools: TOOLS,
    call: (name, input) => call(name, input).catch((err: unknown) => failed(messageOf(err))),
  };
}
