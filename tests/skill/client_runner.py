"""Run the unmodified single-request CLI repeatedly in one test interpreter."""
import contextlib
import io
import json
import os
import runpy
import sys


def request(case):
    os.environ['SHIXU_TOKEN'] = case['token']
    os.environ.pop('SHIXU_TOKEN_OUT', None)
    if 'output' in case:
        os.environ['SHIXU_TOKEN_OUT'] = case['output']
    original = sys.stdin
    try:
        sys.stdin = io.StringIO(json.dumps(case['body']))
        with contextlib.redirect_stdout(io.StringIO()) as result:
            runpy.run_path('scripts/client.py', run_name='__main__')
        data = json.loads(result.getvalue())
        if 'key' in data:
            return {'error': '客户端不应输出密钥'}
        return {'data': data}
    except SystemExit as exc:
        return {'error': str(exc)}
    finally:
        sys.stdin = original


for line in sys.stdin:
    print(json.dumps(request(json.loads(line))), flush=True)
