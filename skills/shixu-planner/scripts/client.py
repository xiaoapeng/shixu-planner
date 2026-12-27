"""Shixu JSON client. Reads exactly one operation from standard input."""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def main():
    base = os.getenv('SHIXU_URL', '').rstrip('/')
    parts = urllib.parse.urlsplit(base)
    if not parts.hostname or parts.username or parts.query or parts.fragment or parts.path:
        sys.exit('请设置 SHIXU_URL 为站点根地址')
    if parts.scheme != 'https' and not (
        parts.scheme == 'http' and parts.hostname in ('localhost', '127.0.0.1', '::1')
    ):
        sys.exit('远端地址必须使用 HTTPS')
    token = os.getenv('SHIXU_TOKEN', '')
    if not token:
        sys.exit('请安全配置 SHIXU_TOKEN')
    headers = {'X-Shixu': '1', 'X-Shixu-Token': token, 'Content-Type': 'application/json'}
    gate = os.getenv('SHIXU_SITE_ACCESS')
    if gate:
        if not parts.hostname.endswith('.chatgpt.site') or parts.scheme != 'https':
            sys.exit('仅向对应的私有站点发送平台凭据')
        headers['OAI-Sites-Authorization'] = 'Bearer ' + gate
    body = json.load(sys.stdin)
    if body['op'] in ('join', 'read', 'report', 'poll', 'preview', 'batch', 'save', 'grant',
                      'versions', 'version', 'snapshot', 'publish') and not body.get('group'):
        sys.exit('请指定 group')
    output = os.getenv('SHIXU_TOKEN_OUT')
    if body['op'] == 'mint' and (not output or os.path.lexists(output)):
        sys.exit('请用 SHIXU_TOKEN_OUT 指定未占用的安全文件路径')
    req = urllib.request.Request(base + '/api/plan', json.dumps(body, ensure_ascii=False, separators=(',', ':')).encode(), headers)
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=20) as res:
            result = json.load(res)
    except urllib.error.HTTPError as err:
        try:
            reason = json.loads(err.read()).get('error')
        except ValueError:
            reason = '检查站点访问授权'
        sys.exit(f'HTTP {err.code} {reason}')
    except (ValueError, OSError):
        sys.exit('服务不可用或返回非 JSON，请检查地址和访问权限。写入前重新读取版本。')
    if 'key' in result:
        secret = result.pop('key')
        if output:
            with os.fdopen(os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as f:
                f.write(secret)
        result['saved'] = bool(output)
    print(json.dumps(result, ensure_ascii=False, separators=(',', ':')))


if __name__ == '__main__':
    main()
