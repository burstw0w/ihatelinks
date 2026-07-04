import sys
import os
import subprocess
import json
import tempfile
import re

SESSION_ID = sys.argv[2] if len(sys.argv) > 2 else ""
url = sys.argv[1]

cookies_file = tempfile.NamedTemporaryFile(mode='w', suffix='.txt', delete=False)
cookies_file.write("# Netscape HTTP Cookie File\n")
cookies_file.write(f".instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\t{SESSION_ID}\n")
cookies_file.close()

try:
    result = subprocess.run([
        "gallery-dl", "-j",
        "--cookies", cookies_file.name,
        url
    ], capture_output=True, text=True)

    if result.returncode != 0:
        print(result.stderr or result.stdout, file=sys.stderr)
        sys.exit(1)

    data = json.loads(result.stdout)

    story_id = None
    m = re.search(r'/stories/[^/?]+/(\d+)', url)
    if m:
        story_id = m.group(1)

    for entry in data:
        if entry[0] == 3:
            media_url = entry[1]
            metadata = entry[2] if len(entry) > 2 else {}

            if story_id and str(metadata.get("media_id", "")) != story_id:
                continue

            if media_url.startswith("ytdl:"):
                is_story = metadata.get("subcategory") == "stories"
                has_music = bool(metadata.get("audio_artist"))
                direct_url = metadata.get("video_url")
                if is_story and direct_url and not has_music:
                    print(direct_url)
                elif is_story and has_music:
                    username = metadata.get("username", "")
                    media_id = metadata.get("media_id", "")
                    story_url = f"https://www.instagram.com/stories/{username}/{media_id}/" if username and media_id else None
                    if story_url:
                        tmpdir = tempfile.mkdtemp(prefix="insta_")
                        out = os.path.join(tmpdir, f"{media_id}.mp4")
                        dl = subprocess.run([
                            "gallery-dl", "--cookies", cookies_file.name,
                            "-D", tmpdir,
                            "--filename", "{media_id}.mp4",
                            story_url
                        ], capture_output=True, text=True)
                        if dl.returncode == 0 and os.path.exists(out):
                            print(out)
                        else:
                            print(dl.stderr or dl.stdout, file=sys.stderr)
                else:
                    actual_url = metadata.get("post_url") or media_url[5:]
                    tmpdir = tempfile.mkdtemp(prefix="insta_")
                    out = os.path.join(tmpdir, "video.mp4")
                    dl = subprocess.run([
                        "yt-dlp", "--cookies", cookies_file.name,
                        "--merge-output-format", "mp4",
                        "-o", out, actual_url
                    ], capture_output=True, text=True)
                    if dl.returncode == 0:
                        print(out)
                    else:
                        print(dl.stderr, file=sys.stderr)
            else:
                print(media_url)

finally:
    os.unlink(cookies_file.name)
