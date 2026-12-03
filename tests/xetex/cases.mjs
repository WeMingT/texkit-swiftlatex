// Complete document inputs and expected font identities.
export const CASES = [
  {
    "id": "base-zh",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node[draw]{\u4e2d\u6587 $x^2$};",
    "raw": "\\tikz\\node[draw]{\u4e2d\u6587 $x^2$};",
    "native": true,
    "expect": {
      "status": "ok",
      "faces": {
        "includes": [
          "NotoSansCJKsc-Regular"
        ]
      },
      "fallback": "none"
    }
  },
  {
    "id": "base-bold",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\textbf{\u7c97\u4f53}};",
    "raw": "\\tikz\\node{\\textbf{\u7c97\u4f53}};",
    "native": true,
    "expect": {
      "status": "ok",
      "runs": [
        {
          "text": "\u7c97\u4f53",
          "face": "NotoSansCJKsc-Bold"
        }
      ],
      "fallback": "none"
    }
  },
  {
    "id": "appendix-a",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "blockPreamble": "\\usepackage{tikz}\n\\usetikzlibrary{arrows.meta, positioning}\n",
    "body": "\n\\begin{tikzpicture}[\n    >=Stealth,\n    box/.style={draw, rectangle, minimum width=1.1cm, minimum height=0.8cm, align=center, font=\\small},\n    node distance=0.6cm and 0.65cm\n]\n    % \u4e3b\u5e72\u8282\u70b9\n    \\node[box] (src) {\u4fe1\u6e90};\n    \\node[box, right=of src] (senc) {\u4fe1\u6e90\\\\\u7f16\u7801};\n    \\node[box, right=of senc] (enc) {\u52a0\u5bc6};\n    \\node[box, right=of enc] (cenc) {\u4fe1\u9053\\\\\u7f16\u7801};\n    \\node[box, right=of cenc] (ch) {\u4fe1\u9053};\n    \\node[box, right=of ch] (cdec) {\u4fe1\u9053\\\\\u89e3\u7801};\n    \\node[box, right=of cdec] (dec) {\u89e3\u5bc6};\n    \\node[box, right=of dec] (sdec) {\u4fe1\u6e90\\\\\u89e3\u7801};\n    \\node[box, right=of sdec] (dst) {\u4fe1\u5bbf};\n\n    % \u4e0b\u65b9\u652f\u8def\u8282\u70b9\n    \\node[box, below=0.8cm of enc] (ekey) {\u52a0\u5bc6\\\\\u5bc6\u94a5};\n    \\node[box, below=0.8cm of ch] (noise) {\u5e72\u6270\u6e90};\n    \\node[box, below=0.8cm of dec] (dkey) {\u89e3\u5bc6\\\\\u5bc6\u94a5};\n\n    % \u4e3b\u5e72\u7bad\u5934\n    \\draw[->] (src) -- node[above] {$u$} (senc);\n    \\draw[->] (senc) -- node[above] {$x$} (enc);\n    \\draw[->] (enc) -- node[above] {$y$} (cenc);\n    \\draw[->] (cenc) -- node[above] {$z$} (ch);\n    \\draw[->] (ch) -- coordinate[midway] (tap) node[above] {$z'$} (cdec);\n    \\draw[->] (cdec) -- node[above] {$y'$} (dec);\n    \\draw[->] (dec) -- node[above] {$x'$} (sdec);\n    \\draw[->] (sdec) -- node[above] {$v$} (dst);\n\n    % \u652f\u8def\u7bad\u5934\n    \\draw[->] (ekey) -- node[right] {$k$} (enc);\n    \\draw[->] (noise) -- (ch);\n    \\draw[->] (tap) -- ++(0,-0.6cm) node[below, font=\\small] {\u7a83\u542c\u8005};\n    \\draw[->] (dkey) -- node[right] {$k$} (dec);\n\\end{tikzpicture}\n",
    "raw": "% alt: \u901a\u4fe1\u7cfb\u7edf\u7684\u7269\u7406\u6a21\u578b\u6846\u56fe\uff1a\u53d1\u7aef\u4f9d\u6b21\u7ecf\u8fc7\u4fe1\u6e90\u3001\u4fe1\u6e90\u7f16\u7801\u3001\u52a0\u5bc6\u3001\u4fe1\u9053\u7f16\u7801\u8fdb\u5165\u4fe1\u9053\uff0c\u6536\u7aef\u4f9d\u6b21\u7ecf\u8fc7\u4fe1\u9053\u89e3\u7801\u3001\u89e3\u5bc6\u3001\u4fe1\u6e90\u89e3\u7801\u5230\u8fbe\u4fe1\u5bbf\uff1b\u52a0\u5bc6\u4e0e\u89e3\u5bc6\u5206\u522b\u53d7\u52a0\u5bc6\u5bc6\u94a5\u548c\u89e3\u5bc6\u5bc6\u94a5\u63a7\u5236\uff0c\u4fe1\u9053\u53d7\u5e72\u6270\u6e90\u5f71\u54cd\u4e14\u8f93\u51fa\u7aef\u5b58\u5728\u7a83\u542c\u8005\n\\usepackage{tikz}\n\\usetikzlibrary{arrows.meta, positioning}\n\\begin{document}\n\\begin{tikzpicture}[\n    >=Stealth,\n    box/.style={draw, rectangle, minimum width=1.1cm, minimum height=0.8cm, align=center, font=\\small},\n    node distance=0.6cm and 0.65cm\n]\n    % \u4e3b\u5e72\u8282\u70b9\n    \\node[box] (src) {\u4fe1\u6e90};\n    \\node[box, right=of src] (senc) {\u4fe1\u6e90\\\\\u7f16\u7801};\n    \\node[box, right=of senc] (enc) {\u52a0\u5bc6};\n    \\node[box, right=of enc] (cenc) {\u4fe1\u9053\\\\\u7f16\u7801};\n    \\node[box, right=of cenc] (ch) {\u4fe1\u9053};\n    \\node[box, right=of ch] (cdec) {\u4fe1\u9053\\\\\u89e3\u7801};\n    \\node[box, right=of cdec] (dec) {\u89e3\u5bc6};\n    \\node[box, right=of dec] (sdec) {\u4fe1\u6e90\\\\\u89e3\u7801};\n    \\node[box, right=of sdec] (dst) {\u4fe1\u5bbf};\n\n    % \u4e0b\u65b9\u652f\u8def\u8282\u70b9\n    \\node[box, below=0.8cm of enc] (ekey) {\u52a0\u5bc6\\\\\u5bc6\u94a5};\n    \\node[box, below=0.8cm of ch] (noise) {\u5e72\u6270\u6e90};\n    \\node[box, below=0.8cm of dec] (dkey) {\u89e3\u5bc6\\\\\u5bc6\u94a5};\n\n    % \u4e3b\u5e72\u7bad\u5934\n    \\draw[->] (src) -- node[above] {$u$} (senc);\n    \\draw[->] (senc) -- node[above] {$x$} (enc);\n    \\draw[->] (enc) -- node[above] {$y$} (cenc);\n    \\draw[->] (cenc) -- node[above] {$z$} (ch);\n    \\draw[->] (ch) -- coordinate[midway] (tap) node[above] {$z'$} (cdec);\n    \\draw[->] (cdec) -- node[above] {$y'$} (dec);\n    \\draw[->] (dec) -- node[above] {$x'$} (sdec);\n    \\draw[->] (sdec) -- node[above] {$v$} (dst);\n\n    % \u652f\u8def\u7bad\u5934\n    \\draw[->] (ekey) -- node[right] {$k$} (enc);\n    \\draw[->] (noise) -- (ch);\n    \\draw[->] (tap) -- ++(0,-0.6cm) node[below, font=\\small] {\u7a83\u542c\u8005};\n    \\draw[->] (dkey) -- node[right] {$k$} (dec);\n\\end{tikzpicture}\n\\end{document}\n",
    "native": true,
    "expect": {
      "status": "ok",
      "text": {
        "includes": [
          "\u4fe1\u6e90",
          "\u7a83\u542c\u8005"
        ]
      },
      "faces": {
        "includes": [
          "NotoSansCJKsc-Regular"
        ]
      },
      "fallback": "none"
    }
  },
  {
    "id": "hangul-zero-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ko"
    ],
    "hangulBlocks": true,
    "body": "\\tikz\\node{\u4e2d\u6587 \ud55c\uae00 {\\rmfamily \ud55c}{\\sffamily \ud55c}{\\ttfamily \ud55c}};",
    "raw": "\\tikz\\node{\u4e2d\u6587 \ud55c\uae00 {\\rmfamily \ud55c}{\\sffamily \ud55c}{\\ttfamily \ud55c}};",
    "expect": {
      "status": "ok",
      "faces": {
        "includes": [
          "NotoSansCJKsc-Regular",
          "NotoSansCJKkr-Regular"
        ]
      },
      "runs": [
        {
          "text": "\ud55c",
          "face": "NotoSansCJKkr-Regular"
        }
      ],
      "fallback": "none"
    }
  },
  {
    "id": "missing-glyph",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\ud840\udc00};",
    "raw": "\\tikz\\node{\ud840\udc00};",
    "expect": {
      "status": "tex-error",
      "firstError": "Missing character",
      "log": {
        "excludes": [
          "! Missing character"
        ]
      }
    }
  },
  {
    "id": "missing-glyph-outside",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\ud840\udc00\\tikz\\node{\u7532};",
    "raw": "\ud840\udc00\\tikz\\node{\u7532};",
    "expect": {
      "status": "tex-error",
      "firstError": "Missing character",
      "log": {
        "includes": [
          "! Missing character"
        ]
      }
    }
  },
  {
    "id": "stray-semicolon",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz{\\node{\u7532};;}",
    "raw": "\\tikz{\\node{\u7532};;}",
    "expect": {
      "status": "ok",
      "log": {
        "includes": [
          "in font nullfont!"
        ]
      },
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKsc-Regular"
        }
      ]
    }
  },
  {
    "id": "icu-family-lookup",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\font\\x=\"Noto Sans CJK SC\" at 10pt \\x \u4e2d\u6587",
    "raw": "\\font\\x=\"Noto Sans CJK SC\" at 10pt \\x \u4e2d\u6587",
    "expect": {
      "status": "ok",
      "faces": {
        "includes": [
          "NotoSansCJKsc-Regular"
        ]
      },
      "fallback": "none"
    }
  },
  {
    "id": "icu-name-table",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\font\\x=\"Noto Sans CJK SC\" at 10pt \\typeout{TEXKIT-FONT=\\fontname\\x}\\tikz\\node{\u4e2d\u6587};",
    "raw": "\\font\\x=\"Noto Sans CJK SC\" at 10pt \\typeout{TEXKIT-FONT=\\fontname\\x}\\tikz\\node{\u4e2d\u6587};",
    "expect": {
      "status": "ok",
      "log": {
        "includes": [
          "Noto Sans CJK SC"
        ]
      },
      "faces": {
        "includes": [
          "NotoSansCJKsc-Regular"
        ]
      },
      "fallback": "none"
    }
  },
  {
    "id": "multiline-text-width",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node[text width=3cm]{\u4e00\u6bb5\u9700\u8981\u81ea\u52a8\u6362\u884c\u7684\u4e2d\u6587\u8bf4\u660e\u6587\u5b57\u2026\u2026};",
    "raw": "\\tikz\\node[text width=3cm]{\u4e00\u6bb5\u9700\u8981\u81ea\u52a8\u6362\u884c\u7684\u4e2d\u6587\u8bf4\u660e\u6587\u5b57\u2026\u2026};",
    "native": true,
    "expect": {
      "status": "ok",
      "textLines": 2,
      "faces": {
        "includes": [
          "NotoSansCJKsc-Regular"
        ]
      },
      "fallback": "none"
    }
  },
  {
    "id": "ctex-default-fontset",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "blockPreamble": "\\usepackage{ctex}",
    "body": "\\tikz\\node{\u4e2d\u6587};",
    "raw": "\\usepackage{ctex}\n\\tikz\\node{\u4e2d\u6587};",
    "expect": {
      "status": "ok",
      "faces": {
        "includes": [
          "NotoSansCJKsc-Regular"
        ]
      },
      "fallback": [
        {
          "request": "[FandolFang-Regular.otf]/OT",
          "actual": "/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf"
        },
        {
          "request": "[FandolFang-Regular.otf]/OT:script=hani;language=dflt;",
          "actual": "/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf"
        },
        {
          "request": "[FandolHei-Bold.otf]/OT:script=hani;language=dflt;",
          "actual": "/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf"
        },
        {
          "request": "[FandolHei-Regular.otf]/OT",
          "actual": "/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf"
        },
        {
          "request": "[FandolHei-Regular.otf]/OT:script=hani;language=dflt;",
          "actual": "/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf"
        },
        {
          "request": "[FandolKai-Regular.otf]/OT:script=hani;language=dflt;",
          "actual": "/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf"
        },
        {
          "request": "[FandolSong-Bold.otf]/OT:script=hani;language=dflt;",
          "actual": "/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf"
        },
        {
          "request": "[FandolSong-Regular.otf]/OT",
          "actual": "/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf"
        },
        {
          "request": "[FandolSong-Regular.otf]/OT:script=hani;language=dflt;",
          "actual": "/texkit-fonts/zh-Hans/NotoSansCJKsc-Regular.otf"
        }
      ]
    }
  },
  {
    "id": "base-ko",
    "main": "ko",
    "languages": [
      "ko"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\ud55c\uad6d\uc5b4};",
    "raw": "\\tikz\\node{\ud55c\uad6d\uc5b4};",
    "native": true,
    "expect": {
      "status": "ok",
      "faces": {
        "includes": [
          "NotoSansCJKkr-Regular"
        ]
      },
      "fallback": "none"
    }
  },
  {
    "id": "base-ja",
    "main": "ja",
    "languages": [
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u304b\u306a\u6f22\u5b57};",
    "raw": "\\tikz\\node{\u304b\u306a\u6f22\u5b57};",
    "native": true,
    "expect": {
      "status": "ok",
      "fallback": "none",
      "faces": {
        "includes": [
          "NotoSansCJKjp-Regular"
        ]
      }
    }
  },
  {
    "id": "base-mix",
    "main": "ja",
    "languages": [
      "ja",
      "ko"
    ],
    "hangulBlocks": true,
    "body": "\\tikz\\node{\u6f22\u5b57\u304b\u306a\ud55c\uae00};",
    "raw": "\\tikz\\node{\u6f22\u5b57\u304b\u306a\ud55c\uae00};",
    "native": true,
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u304b\u306a",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\ud55c",
          "face": "NotoSansCJKkr-Regular"
        }
      ]
    }
  },
  {
    "id": "base-pgfplots",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\begin{tikzpicture}\\begin{axis}[xlabel={\u6a2a\u8f74 $\\bm{x}$},ylabel={\u7eb5\u8f74 \\si{\\metre}},width=5cm,height=4cm]\\addplot coordinates{(0,0)(1,1)(2,4)};\\end{axis}\\end{tikzpicture}",
    "blockPreamble": "\\usepackage{pgfplots,siunitx,bm}\\pgfplotsset{compat=1.18}",
    "raw": "\\usepackage{pgfplots,siunitx,bm}\\pgfplotsset{compat=1.18}\n\\begin{tikzpicture}\\begin{axis}[xlabel={\u6a2a\u8f74 $\\bm{x}$},ylabel={\u7eb5\u8f74 \\si{\\metre}},width=5cm,height=4cm]\\addplot coordinates{(0,0)(1,1)(2,4)};\\end{axis}\\end{tikzpicture}",
    "native": true,
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "base-graphics",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\begin{tikzpicture}\\node[draw,drop shadow,fill=blue!20]{\u4e2d\u6587};\\fill[pattern=north east lines,opacity=.5](1,0)rectangle(2,1);\\draw[decorate,decoration=zigzag](0,-1)--(2,-1);\\fill[red,path fading=east](3,0)rectangle(4,1);\\end{tikzpicture}",
    "blockPreamble": "\\usetikzlibrary{shadows,patterns,decorations.pathmorphing,fadings}",
    "raw": "\\usetikzlibrary{shadows,patterns,decorations.pathmorphing,fadings}\n\\begin{tikzpicture}\\node[draw,drop shadow,fill=blue!20]{\u4e2d\u6587};\\fill[pattern=north east lines,opacity=.5](1,0)rectangle(2,1);\\draw[decorate,decoration=zigzag](0,-1)--(2,-1);\\fill[red,path fading=east](3,0)rectangle(4,1);\\end{tikzpicture}",
    "native": true,
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "base-unicode-math",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d\u6587 $\\symbf{x}+\\int_0^1 t\\,dt$};",
    "blockPreamble": "\\usepackage{unicode-math}\\setmathfont{latinmodern-math.otf}",
    "raw": "\\usepackage{unicode-math}\\setmathfont{latinmodern-math.otf}\n\\tikz\\node{\u4e2d\u6587 $\\symbf{x}+\\int_0^1 t\\,dt$};",
    "native": true,
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "zh-hant",
    "main": "zh-Hant",
    "languages": [
      "zh-Hant"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u7e41\u9ad4\u4e2d\u6587};",
    "raw": "\\tikz\\node{\u7e41\u9ad4\u4e2d\u6587};",
    "native": true,
    "expect": {
      "status": "ok",
      "fallback": "none",
      "faces": {
        "includes": [
          "NotoSansCJKtc-Regular"
        ]
      }
    }
  },
  {
    "id": "ko-outside-ksx1001",
    "main": "ko",
    "languages": [
      "ko"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\ub620\ubc29\uac01\ud558};",
    "raw": "\\tikz\\node{\ub620\ubc29\uac01\ud558};",
    "native": true,
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "includes": [
          "\ub620"
        ]
      },
      "faces": {
        "includes": [
          "NotoSansCJKkr-Regular"
        ]
      }
    }
  },
  {
    "id": "guard-setcjk-without-load",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "guard-fontspec-no-math",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage[no-math]{fontspec}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\usepackage[no-math]{fontspec}\\setCJKmainfont{Noto Sans CJK JP}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ],
      "log": {
        "excludes": [
          "Option clash"
        ]
      }
    }
  },
  {
    "id": "guard-fontspec-macro-options",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\newcommand\\MyFontOptions{no-math}\\usepackage[\\MyFontOptions]{fontspec}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\newcommand\\MyFontOptions{no-math}\\usepackage[\\MyFontOptions]{fontspec}\\setCJKmainfont{Noto Sans CJK JP}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ],
      "log": {
        "excludes": [
          "Option clash"
        ]
      }
    }
  },
  {
    "id": "guard-require-pass-crossline",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\ExplSyntaxOn\\bool_if:NTF\\g__xeCJK_math_bool{\\typeout{CJK-MATH=YES}}{\\typeout{CJK-MATH=NO}}\\ExplSyntaxOff\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\PassOptionsToPackage{CJKmath}{xeCJK}\n\\RequirePackage\n{xeCJK}\n\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont\n{Noto Sans CJK JP}",
    "raw": "\\PassOptionsToPackage{CJKmath}{xeCJK}\n\\RequirePackage\n{xeCJK}\n\\setCJKmainfont\n{Noto Sans CJK JP}\n\\ExplSyntaxOn\\bool_if:NTF\\g__xeCJK_math_bool{\\typeout{CJK-MATH=YES}}{\\typeout{CJK-MATH=NO}}\\ExplSyntaxOff\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ],
      "log": {
        "includes": [
          "CJK-MATH=YES"
        ],
        "excludes": [
          "CJK-MATH=NO"
        ]
      }
    }
  },
  {
    "id": "guard-iffalse-load-then-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\iffalse\\usepackage{xeCJK}\\fi\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\iffalse\\usepackage{xeCJK}\\fi\\setCJKmainfont{Noto Sans CJK JP}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "guard-first-skipped",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}};",
    "blockPreamble": "\\iffalse\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}\\fi\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKsansfont{Noto Sans CJK JP}",
    "raw": "\\iffalse\\setCJKmainfont{Noto Sans CJK JP}\\fi\\setCJKsansfont{Noto Sans CJK JP}\n\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e59",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "guard-let-and-tests",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\let\\SetA=\\setCJKmainfont\\let\\SetB\\setCJKmainfont\\let \\SetC = \\setCJKmainfont\\ifdefined\\setCJKmainfont\\fi\\ifx\\setCJKmainfont\\relax\\fi\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\let\\SetA=\\setCJKmainfont\\let\\SetB\\setCJKmainfont\\let \\SetC = \\setCJKmainfont\\ifdefined\\setCJKmainfont\\fi\\ifx\\setCJKmainfont\\relax\\fi\\setCJKmainfont{Noto Sans CJK JP}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "guard-let-comment-boundary",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\ifx\\Saved X\\typeout{SAVED-X=YES}\\else\\typeout{SAVED-X=NO}\\fi\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\let\\Saved% note\nX\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\documentclass{standalone}\n\\let\\Saved% note\nX\\setCJKmainfont{Noto Sans CJK JP}\n\\begin{document}\n\\ifx\\Saved X\\typeout{SAVED-X=YES}\\else\\typeout{SAVED-X=NO}\\fi\\tikz\\node{\u4e2d};\n\\end{document}\n",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ],
      "log": {
        "includes": [
          "SAVED-X=YES"
        ],
        "excludes": [
          "SAVED-X=NO"
        ]
      }
    }
  },
  {
    "id": "guard-font-name-comment-join",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK J% note\n    P}",
    "raw": "\\setCJKmainfont{Noto Sans CJK J% note\n    P}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "font-name-whitespace",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{ Noto Sans CJK\n    JP }",
    "raw": "\\setCJKmainfont{ Noto Sans CJK\n    JP }\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "builtin-name-forms",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{{\\FA \u7532}{\\FB \u4e59}{\\FC \u4e19}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\newCJKfontfamily\\FA{Noto Sans CJK JP}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\newCJKfontfamily\\FB{NotoSansCJKjp-Bold}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\newCJKfontfamily\\FC{Noto Sans CJK JP-Bold}",
    "raw": "\\newCJKfontfamily\\FA{Noto Sans CJK JP}\\newCJKfontfamily\\FB{NotoSansCJKjp-Bold}\\newCJKfontfamily\\FC{Noto Sans CJK JP-Bold}\n\\tikz\\node{{\\FA \u7532}{\\FB \u4e59}{\\FC \u4e19}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\u4e59",
          "face": "NotoSansCJKjp-Bold"
        },
        {
          "text": "\u4e19",
          "face": "NotoSansCJKjp-Bold"
        }
      ]
    }
  },
  {
    "id": "builtin-name-positions",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d\\textbf{\u7c97}{\\CJKfamily{jp}\u7532}{\\FS \u4e19\\textbf{\u4e01}}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK SC}[BoldFont=Noto Sans CJK JP Bold]\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKfamilyfont{jp}{Noto Sans CJK JP}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\newCJKfontfamily\\FS{NotoSansCJKjp}[Extension=.otf,UprightFont=*-Regular,BoldFont=*-Bold]",
    "raw": "\\setCJKmainfont{Noto Sans CJK SC}[BoldFont=Noto Sans CJK JP Bold]\\setCJKfamilyfont{jp}{Noto Sans CJK JP}\\newCJKfontfamily\\FS{NotoSansCJKjp}[Extension=.otf,UprightFont=*-Regular,BoldFont=*-Bold]\n\\tikz\\node{\u4e2d\\textbf{\u7c97}{\\CJKfamily{jp}\u7532}{\\FS \u4e19\\textbf{\u4e01}}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u7c97",
          "face": "NotoSansCJKjp-Bold"
        },
        {
          "text": "\u7532",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\u4e19",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\u4e01",
          "face": "NotoSansCJKjp-Bold"
        }
      ]
    }
  },
  {
    "id": "package-name-internal-space",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{Hello};",
    "blockPreamble": "\\usepackage{font spec}\\IfPackageLoadedTF{fontspec}{\\typeout{PACKAGE-LOADED=YES}}{\\typeout{PACKAGE-LOADED=NO}}",
    "raw": "\\usepackage{font spec}\\IfPackageLoadedTF{fontspec}{\\typeout{PACKAGE-LOADED=YES}}{\\typeout{PACKAGE-LOADED=NO}}\n\\tikz\\node{Hello};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "includes": [
          "Hello"
        ]
      },
      "log": {
        "includes": [
          "PACKAGE-LOADED=YES"
        ],
        "excludes": [
          "PACKAGE-LOADED=NO"
        ]
      }
    }
  },
  {
    "id": "package-name-newline",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{Hello};",
    "blockPreamble": "\\RequirePackage{font\n    spec}\\IfPackageLoadedTF{fontspec}{\\typeout{PACKAGE-LOADED=YES}}{\\typeout{PACKAGE-LOADED=NO}}",
    "raw": "\\RequirePackage{font\n    spec}\\IfPackageLoadedTF{fontspec}{\\typeout{PACKAGE-LOADED=YES}}{\\typeout{PACKAGE-LOADED=NO}}\n\\tikz\\node{Hello};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "includes": [
          "Hello"
        ]
      },
      "log": {
        "includes": [
          "PACKAGE-LOADED=YES"
        ],
        "excludes": [
          "PACKAGE-LOADED=NO"
        ]
      }
    }
  },
  {
    "id": "package-name-list",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{Hello};",
    "blockPreamble": "\\usepackage{amsmath, xe CJK}\\IfPackageLoadedTF{xeCJK}{\\typeout{PACKAGE-LOADED=YES}}{\\typeout{PACKAGE-LOADED=NO}}",
    "raw": "\\usepackage{amsmath, xe CJK}\\IfPackageLoadedTF{xeCJK}{\\typeout{PACKAGE-LOADED=YES}}{\\typeout{PACKAGE-LOADED=NO}}\n\\tikz\\node{Hello};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "includes": [
          "Hello"
        ]
      },
      "log": {
        "includes": [
          "PACKAGE-LOADED=YES"
        ],
        "excludes": [
          "PACKAGE-LOADED=NO"
        ]
      }
    }
  },
  {
    "id": "guard-loaded-options-kept",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\ExplSyntaxOn\\bool_if:NTF\\g__xeCJK_math_bool{\\typeout{CJK-MATH=YES}}{\\typeout{CJK-MATH=NO}}\\ExplSyntaxOff\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage[CJKmath]{xeCJK}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\usepackage[CJKmath]{xeCJK}\\setCJKmainfont{Noto Sans CJK JP}\n\\ExplSyntaxOn\\bool_if:NTF\\g__xeCJK_math_bool{\\typeout{CJK-MATH=YES}}{\\typeout{CJK-MATH=NO}}\\ExplSyntaxOff\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ],
      "log": {
        "includes": [
          "CJK-MATH=YES"
        ],
        "excludes": [
          "Option clash",
          "CJK-MATH=NO"
        ]
      }
    }
  },
  {
    "id": "guard-expandafter-prefix",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\newcommand\\MyFont{Noto Sans CJK JP}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\expandafter\\setCJKmainfont\\expandafter{\\MyFont}",
    "raw": "\\newcommand\\MyFont{Noto Sans CJK JP}\\expandafter\\setCJKmainfont\\expandafter{\\MyFont}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "guard-expandafter-loaded",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\newcommand\\MyFont{Noto Sans CJK JP}\\usepackage{xeCJK}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\expandafter\\setCJKmainfont\\expandafter{\\MyFont}",
    "raw": "\\newcommand\\MyFont{Noto Sans CJK JP}\\usepackage{xeCJK}\\expandafter\\setCJKmainfont\\expandafter{\\MyFont}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "guard-expandafter-three-prefix-control",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{\u4e2d}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\newcommand\\MyFont{Noto Sans CJK JP}\\usepackage{xeCJK}\\expandafter\\expandafter\\expandafter\\setCJKmainfont\\expandafter{\\MyFont}",
    "nativeControlOnly": true,
    "native": true,
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "guard-expandafter-three-prefix",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{\u4e2d}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\newcommand\\MyFont{Noto Sans CJK JP}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\expandafter\\expandafter\\expandafter\\setCJKmainfont\\expandafter{\\MyFont}",
    "raw": "\\newcommand\\MyFont{Noto Sans CJK JP}\\expandafter\\expandafter\\expandafter\\setCJKmainfont\\expandafter{\\MyFont}\n\\setbox0=\\hbox{\u4e2d}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d};",
    "native": true,
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ],
      "markerSameAs": {
        "marker": "TEXKIT-W",
        "caseId": "guard-expandafter-three-prefix-control"
      }
    }
  },
  {
    "id": "guard-expandafter-crossline",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "A\\tikz\\node{\u4e2d\\textbf{\u7c97}};",
    "blockPreamble": "\\newcommand\\MyFont{Noto Sans CJK JP}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\expandafter\n\\setCJKmainfont\n\\expandafter\n{\\MyFont}",
    "raw": "\\newcommand\\MyFont{Noto Sans CJK JP}\\expandafter\n\\setCJKmainfont\n\\expandafter\n{\\MyFont}A\\tikz\\node{\u4e2d\\textbf{\u7c97}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\u7c97",
          "face": "NotoSansCJKjp-Bold"
        }
      ],
      "text": {
        "excludes": [
          "BoldFont"
        ]
      }
    }
  },
  {
    "id": "guard-expandafter-comment",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "A\\tikz\\node{\u4e2d\\textbf{\u7c97}};",
    "blockPreamble": "\\newcommand\\MyFont{Noto Sans CJK JP}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\expandafter% note\n% note\n\\setCJKmainfont\\expandafter{\\MyFont}",
    "raw": "\\newcommand\\MyFont{Noto Sans CJK JP}\\expandafter% note\n% note\n\\setCJKmainfont\\expandafter{\\MyFont}A\\tikz\\node{\u4e2d\\textbf{\u7c97}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\u7c97",
          "face": "NotoSansCJKjp-Bold"
        }
      ],
      "text": {
        "excludes": [
          "BoldFont"
        ]
      }
    }
  },
  {
    "id": "guard-expandafter-post-options",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d\\textbf{\u7c97}};",
    "blockPreamble": "\\newcommand\\MyFont{Noto Sans CJK JP}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\expandafter\\setCJKmainfont\\expandafter{\\MyFont}\n[BoldFont=Noto Sans CJK JP Bold]",
    "raw": "\\newcommand\\MyFont{Noto Sans CJK JP}\\expandafter\\setCJKmainfont\\expandafter{\\MyFont}\n[BoldFont=Noto Sans CJK JP Bold]\\tikz\\node{\u4e2d\\textbf{\u7c97}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\u7c97",
          "face": "NotoSansCJKjp-Bold"
        }
      ],
      "text": {
        "excludes": [
          "BoldFont"
        ]
      }
    }
  },
  {
    "id": "guard-expandafter-operands",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\ifx\\SavedEA\\expandafter\\typeout{SAVED-EA=YES}\\else\\typeout{SAVED-EA=NO}\\fi\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\let\\SavedEA=\\expandafter\\newcommand\\HoldEA{\\expandafter}\\ifdefined\\expandafter\\fi\\ifx\\expandafter\\relax\\fi\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\let\\SavedEA=\\expandafter\\newcommand\\HoldEA{\\expandafter}\\ifdefined\\expandafter\\fi\\ifx\\expandafter\\relax\\fi\\setCJKmainfont{Noto Sans CJK JP}\n\\ifx\\SavedEA\\expandafter\\typeout{SAVED-EA=YES}\\else\\typeout{SAVED-EA=NO}\\fi\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ],
      "log": {
        "includes": [
          "SAVED-EA=YES"
        ],
        "excludes": [
          "SAVED-EA=NO"
        ]
      }
    }
  },
  {
    "id": "guard-expandafter-inner",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\newcommand\\MyFont{Noto Sans CJK JP}\\expandafter\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont\\expandafter{\\MyFont}",
    "nativeControlOnly": true,
    "env": {
      "TEXKIT_FONT_FALLBACK": null,
      "TEXKIT_FONT_FALLBACK_BOLD": null
    },
    "expect": {
      "status": "tex-error",
      "fallback": "none",
      "firstError": "Package fontspec Error"
    }
  },
  {
    "id": "defaults-hidden-load",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "blockPreamble": "\\newcommand\\LoadCJK{\\usepackage{xeCJK}}\\LoadCJK",
    "raw": "\\newcommand\\LoadCJK{\\usepackage{xeCJK}}\\LoadCJK\n\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e59",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e19",
          "face": "NotoSansCJKsc-Regular"
        }
      ]
    }
  },
  {
    "id": "defaults-ctex-fontset-none",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "blockPreamble": "\\usepackage[fontset=none]{ctex}",
    "raw": "\\usepackage[fontset=none]{ctex}\n\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "native": true,
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e59",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e19",
          "face": "NotoSansCJKsc-Regular"
        }
      ]
    }
  },
  {
    "id": "defaults-direct-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\n\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "native": true,
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\u4e59",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e19",
          "face": "NotoSansCJKsc-Regular"
        }
      ]
    }
  },
  {
    "id": "defaults-macro-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "blockPreamble": "\\newcommand\\Cfg{\\setCJKmainfont{Noto Sans CJK JP}}\\usepackage{xeCJK}\\Cfg",
    "raw": "\\newcommand\\Cfg{\\setCJKmainfont{Noto Sans CJK JP}}\\usepackage{xeCJK}\\Cfg\n\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\u4e59",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e19",
          "face": "NotoSansCJKsc-Regular"
        }
      ]
    }
  },
  {
    "id": "defaults-unexecuted-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "blockPreamble": "\\iffalse\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}\\fi",
    "raw": "\\iffalse\\setCJKmainfont{Noto Sans CJK JP}\\fi\n\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e59",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e19",
          "face": "NotoSansCJKsc-Regular"
        }
      ],
      "faces": {
        "excludes": [
          "NotoSansCJKjp-Regular"
        ]
      }
    }
  },
  {
    "id": "defaults-only-sans",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKsansfont{Noto Sans CJK JP}",
    "raw": "\\setCJKsansfont{Noto Sans CJK JP}\n\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e59",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\u4e19",
          "face": "NotoSansCJKsc-Regular"
        }
      ]
    }
  },
  {
    "id": "defaults-only-mono",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmonofont{Noto Sans CJK JP}",
    "raw": "\\setCJKmonofont{Noto Sans CJK JP}\n\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e59",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e19",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "defaults-all-three",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKsansfont{Noto Sans CJK JP}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmonofont{Noto Sans CJK JP}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\\setCJKsansfont{Noto Sans CJK JP}\\setCJKmonofont{Noto Sans CJK JP}\n\\tikz\\node{{\\rmfamily \u7532}{\\sffamily \u4e59}{\\ttfamily \u4e19}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\u4e59",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\u4e19",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "defaults-familydefault-sf",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja",
      "ko"
    ],
    "hangulBlocks": true,
    "body": "\\tikz\\node{{\\rmfamily \ud55c}};",
    "blockPreamble": "\\renewcommand\\familydefault{\\sfdefault}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\renewcommand\\familydefault{\\sfdefault}\\setCJKmainfont{Noto Sans CJK JP}\n\\tikz\\node{{\\rmfamily \ud55c}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\ud55c",
          "face": "NotoSansCJKkr-Regular"
        }
      ]
    }
  },
  {
    "id": "defaults-familydefault-tt-missing",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja",
      "ko"
    ],
    "hangulBlocks": true,
    "body": "\\tikz\\node{{\\rmfamily \ud55c}};",
    "blockPreamble": "\\renewcommand\\familydefault{\\ttdefault}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmonofont{Noto Sans CJK JP}",
    "raw": "\\renewcommand\\familydefault{\\ttdefault}\\setCJKmainfont{Noto Sans CJK JP}\\setCJKmonofont{Noto Sans CJK JP}\n\\tikz\\node{{\\rmfamily \ud55c}};",
    "expect": {
      "status": "tex-error",
      "fallback": "none",
      "firstError": "Missing character"
    }
  },
  {
    "id": "hangul-user-sans-borrows",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja",
      "ko"
    ],
    "hangulBlocks": true,
    "body": "\\tikz\\node{{\\sffamily \ud55c}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKsansfont{Noto Sans CJK JP}",
    "raw": "\\setCJKsansfont{Noto Sans CJK JP}\n\\tikz\\node{{\\sffamily \ud55c}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\ud55c",
          "face": "NotoSansCJKkr-Regular"
        }
      ]
    }
  },
  {
    "id": "hangul-user-sans-scale",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja",
      "ko"
    ],
    "hangulBlocks": true,
    "body": "{\\sffamily\\setbox0=\\hbox{\u4e59}\\typeout{W-HAN=\\the\\wd0}\\setbox0=\\hbox{\ud55c}\\typeout{W-HANGUL=\\the\\wd0}\\tikz\\node{\u4e59\ud55c};}",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKsansfont{Noto Sans CJK JP}[Scale=1.2]",
    "raw": "\\setCJKsansfont{Noto Sans CJK JP}[Scale=1.2]\n{\\sffamily\\setbox0=\\hbox{\u4e59}\\typeout{W-HAN=\\the\\wd0}\\setbox0=\\hbox{\ud55c}\\typeout{W-HANGUL=\\the\\wd0}\\tikz\\node{\u4e59\ud55c};}",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-HAN=11.99997pt",
          "W-HANGUL=9.2pt"
        ]
      },
      "runs": [
        {
          "text": "\u4e59",
          "face": "NotoSansCJKjp-Regular"
        },
        {
          "text": "\ud55c",
          "face": "NotoSansCJKkr-Regular"
        }
      ]
    }
  },
  {
    "id": "hangul-user-declares-block",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ko"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{\ud55c}\\typeout{W-HANGUL=\\the\\wd0}\\tikz\\node{\ud55c};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock{Hangul}{\"AC00->\"D7A3}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK SC}[Hangul={[Scale=1.2]{Noto Sans CJK KR}},Scale=1.2]",
    "raw": "\\xeCJKDeclareSubCJKBlock{Hangul}{\"AC00->\"D7A3}\\setCJKmainfont{Noto Sans CJK SC}[Hangul={[Scale=1.2]{Noto Sans CJK KR}},Scale=1.2]\n\\setbox0=\\hbox{\ud55c}\\typeout{W-HANGUL=\\the\\wd0}\\tikz\\node{\ud55c};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-HANGUL=11.03998pt"
        ]
      },
      "runs": [
        {
          "text": "\ud55c",
          "face": "NotoSansCJKkr-Regular"
        }
      ]
    }
  },
  {
    "id": "hangul-all-user-families",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ko"
    ],
    "hangulBlocks": true,
    "body": "\\tikz\\node{{\\rmfamily \ud55c}{\\sffamily \ud55c}{\\ttfamily \ud55c}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK KR}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKsansfont{Noto Sans CJK KR}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmonofont{Noto Sans CJK KR}",
    "raw": "\\setCJKmainfont{Noto Sans CJK KR}\\setCJKsansfont{Noto Sans CJK KR}\\setCJKmonofont{Noto Sans CJK KR}\n\\tikz\\node{{\\rmfamily \ud55c}{\\sffamily \ud55c}{\\ttfamily \ud55c}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\ud55c",
          "face": "NotoSansCJKkr-Regular"
        }
      ],
      "faces": {
        "excludes": [
          "NotoSansCJKsc-Regular"
        ]
      }
    }
  },
  {
    "id": "hangul-jamo-nfc-nfd",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ko"
    ],
    "hangulBlocks": true,
    "body": "\\global\\tracingoutput=1\\global\\showboxbreadth=100\\global\\showboxdepth=100\\tikz\\node{\\hbox to 30pt{\u4e2d\ud55c\u1112\u1161\u11ab\u4e2d}};",
    "raw": "\\global\\tracingoutput=1\\global\\showboxbreadth=100\\global\\showboxdepth=100\\tikz\\node{\\hbox to 30pt{\u4e2d\ud55c\u1112\u1161\u11ab\u4e2d}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "jamoContiguous": true,
      "runs": [
        {
          "text": "\u1112\u1161\u11ab",
          "face": "NotoSansCJKkr-Regular"
        }
      ],
      "log": {
        "excludes": [
          "! OK"
        ]
      }
    }
  },
  {
    "id": "hangul-jamo-split-control",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ko"
    ],
    "hangulBlocks": true,
    "body": "\\global\\tracingoutput=1\\global\\showboxbreadth=100\\global\\showboxdepth=100\\tikz\\node{\\hbox to 30pt{\u4e2d\ud55c\u1112\u1161\u11ab\u4e2d}};",
    "omitHeaderLine": "\\XeTeXinterchartoks\\XeTeXcharclass\"1100 \\XeTeXcharclass\"1100 = {}",
    "nativeControlOnly": true,
    "native": false,
    "expect": {
      "status": "ok",
      "jamoContiguous": false
    }
  },
  {
    "id": "hangul-bold-syllable",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ko"
    ],
    "hangulBlocks": true,
    "body": "\\tikz\\node{\\textbf{\ud55c}};",
    "raw": "\\tikz\\node{\\textbf{\ud55c}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\ud55c",
          "face": "NotoSansCJKkr-Bold"
        }
      ]
    }
  },
  {
    "id": "full-doc-preamble-intact",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\newcommand\\MyFont{Noto Sans CJK JP}\\newcommand\\MyFontOptions{no-math}\\usepackage[\\MyFontOptions]{fontspec}\\makeatletter\\newcommand\\my@marker{OK}\\makeatother\\ExplSyntaxOn\\tl_new:N\\l_texkit_probe_tl\\ExplSyntaxOff\\iffalse\\usepackage{xeCJK}\\fi\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{\\MyFont}",
    "raw": "\\documentclass{standalone}\n\\newcommand\\MyFont{Noto Sans CJK JP}\\newcommand\\MyFontOptions{no-math}\\usepackage[\\MyFontOptions]{fontspec}\\makeatletter\\newcommand\\my@marker{OK}\\makeatother\\ExplSyntaxOn\\tl_new:N\\l_texkit_probe_tl\\ExplSyntaxOff\\iffalse\\usepackage{xeCJK}\\fi\\setCJKmainfont{\\MyFont}\n\\begin{document}\n\\tikz\\node{\u4e2d};\n\\end{document}\n",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ],
      "log": {
        "excludes": [
          "Option clash"
        ]
      }
    }
  },
  {
    "id": "full-doc-let-operands",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\let\\SetA=\\setCJKmainfont\\let\\SetB\\setCJKmainfont\\let \\SetC = \\setCJKmainfont\\ifdefined\\setCJKmainfont\\fi\\ifx\\setCJKmainfont\\relax\\fi\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\documentclass{standalone}\n\\let\\SetA=\\setCJKmainfont\\let\\SetB\\setCJKmainfont\\let \\SetC = \\setCJKmainfont\\ifdefined\\setCJKmainfont\\fi\\ifx\\setCJKmainfont\\relax\\fi\\setCJKmainfont{Noto Sans CJK JP}\n\\begin{document}\n\\tikz\\node{\u4e2d};\n\\end{document}\n",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "short-preamble-font-macro",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\begin{tikzpicture}\\node{\u4e2d};\\end{tikzpicture}",
    "blockPreamble": "\\newcommand\\MyFont{Noto Sans CJK JP}\n\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{\\MyFont}",
    "raw": "\\newcommand\\MyFont{Noto Sans CJK JP}\n\\setCJKmainfont{\\MyFont}\n\\begin{tikzpicture}\\node{\u4e2d};\\end{tikzpicture}",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "short-sameline-crossline-macro",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\Lbl{\u4e2d}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK SC}\\newcommand\\Lbl[1]{%\n\\textbf{#1}}",
    "raw": "\\setCJKmainfont{Noto Sans CJK SC}\\newcommand\\Lbl[1]{%\n\\textbf{#1}}\n\\tikz\\node{\\Lbl{\u4e2d}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKsc-Bold"
        }
      ]
    }
  },
  {
    "id": "short-resizebox-wrapper",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\resizebox{3cm}{!}{%\n\\begin{tikzpicture}\\node{\u4e2d};\\end{tikzpicture}}",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\n\\resizebox{3cm}{!}{%\n\\begin{tikzpicture}\\node{\u4e2d};\\end{tikzpicture}}",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "short-uncalled-multiline-macro",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\newcommand\\Unused{%\n\\setCJKmainfont{Noto Sans CJK JP}}\n\\tikz\\node{\u4e2d};",
    "raw": "\\newcommand\\Unused{%\n\\setCJKmainfont{Noto Sans CJK JP}}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "faces": {
        "excludes": [
          "NotoSansCJKjp-Regular"
        ]
      },
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKsc-Regular"
        }
      ]
    }
  },
  {
    "id": "short-sameline-config-tikz",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "short-sameline-config-begin",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\begin{tikzpicture}\\node{\u4e2d};\\end{tikzpicture}",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\\begin{tikzpicture}\\node{\u4e2d};\\end{tikzpicture}",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "short-sameline-config-wrapper",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\resizebox{2cm}{!}{\\tikz\\node{\u4e2d};}",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\\resizebox{2cm}{!}{\\tikz\\node{\u4e2d};}",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "short-tikzset-then-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\tikzset{every node/.style={draw}}\n\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\tikzset{every node/.style={draw}}\n\\setCJKmainfont{Noto Sans CJK JP}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "body-false-branch-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u7532};\n\\iffalse\\setCJKmainfont{Noto Sans CJK JP}\\fi\n\\tikz\\node{\u4e59};",
    "raw": "\\tikz\\node{\u7532};\n\\iffalse\\setCJKmainfont{Noto Sans CJK JP}\\fi\n\\tikz\\node{\u4e59};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u7532",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u4e59",
          "face": "NotoSansCJKsc-Regular"
        }
      ]
    }
  },
  {
    "id": "body-direct-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u7532};\n\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\tikz\\node{\u7532};\n\\setCJKmainfont{Noto Sans CJK JP}",
    "expect": {
      "status": "tex-error",
      "fallback": "none",
      "firstError": "LaTeX Error: Can be used only in preamble"
    }
  },
  {
    "id": "body-usepackage",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u7532};\n\\usepackage{amsmath}",
    "raw": "\\tikz\\node{\u7532};\n\\usepackage{amsmath}",
    "expect": {
      "status": "tex-error",
      "fallback": "none",
      "firstError": "LaTeX Error: Can be used only in preamble"
    }
  },
  {
    "id": "body-usetikzlibrary",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u7532};\n\\usetikzlibrary{arrows.meta}\n\\tikz\\draw[-Stealth](0,0)--(1,0);",
    "raw": "\\tikz\\node{\u7532};\n\\usetikzlibrary{arrows.meta}\n\\tikz\\draw[-Stealth](0,0)--(1,0);",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "unsupported-condition-across",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\fi\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\iffalse\n\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\iffalse\n\\setCJKmainfont{Noto Sans CJK JP}\n\\fi\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "tex-error",
      "fallback": "none"
    }
  },
  {
    "id": "unsupported-begin-document-in-condition",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\fi\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\iffalse",
    "raw": "\\iffalse\\begin{document}\\fi\\tikz\\node{\u4e2d};\\end{document}",
    "expect": {
      "status": "tex-error",
      "fallback": "none"
    }
  },
  {
    "id": "unsupported-text-before-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "A\n\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "A\n\\setCJKmainfont{Noto Sans CJK JP}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "tex-error",
      "fallback": "none",
      "firstError": "LaTeX Error: Missing \\begin{document}"
    }
  },
  {
    "id": "unsupported-text-then-false-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "A\n\\iffalse\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}\\fi",
    "raw": "A\n\\iffalse\\setCJKmainfont{Noto Sans CJK JP}\\fi\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "tex-error",
      "fallback": "none",
      "firstError": "LaTeX Error: Missing \\begin{document}"
    }
  },
  {
    "id": "unsupported-command-after-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}\\textbf{A}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\\textbf{A}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "tex-error",
      "fallback": "none",
      "firstError": "LaTeX Error: Missing \\begin{document}"
    }
  },
  {
    "id": "unsupported-crossline-newcommand",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "{\\textbf{#1}}\n\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}\\newcommand*{\\Hl}[1]",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\\newcommand*{\\Hl}[1]\n{\\textbf{#1}}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "tex-error",
      "fallback": "none",
      "firstError": "LaTeX Error: Missing \\begin{document}"
    }
  },
  {
    "id": "unsupported-crossline-tikzstyle",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "draw\n]\n\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}\\tikzstyle{box}=[",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\\tikzstyle{box}=[\ndraw\n]\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "tex-error",
      "fallback": "none",
      "firstError": "LaTeX Error: Missing \\begin{document}"
    }
  },
  {
    "id": "split-bare-char-same-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "A\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}A\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "split-bare-char-next-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "A\n\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}A\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "split-chars-in-args-defs-comments",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\textbf{\u4e2d}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}[BoldFont=Noto Sans CJK JP Bold]\\newcommand\\X{A}% A",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}[BoldFont=Noto Sans CJK JP Bold]\\newcommand\\X{A}% A\n\\tikz\\node{\\textbf{\u4e2d}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Bold"
        }
      ]
    }
  },
  {
    "id": "split-literal-percent",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\%\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage{fontspec}",
    "raw": "\\usepackage{fontspec}\\%\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "split-literal-hash",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\#\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage{fontspec}",
    "raw": "\\usepackage{fontspec}\\#\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "split-literal-dollar",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\$\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage{fontspec}",
    "raw": "\\usepackage{fontspec}\\$\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "split-literal-amp",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\&\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage{fontspec}",
    "raw": "\\usepackage{fontspec}\\&\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "split-literal-underscore",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\_\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage{fontspec}",
    "raw": "\\usepackage{fontspec}\\_\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "split-literal-lbrace",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\{\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage{fontspec}",
    "raw": "\\usepackage{fontspec}\\{\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "split-literal-rbrace",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\}\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage{fontspec}",
    "raw": "\\usepackage{fontspec}\\}\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "split-literal-next-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\%\n\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage{fontspec}",
    "raw": "\\usepackage{fontspec}\\%\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "split-literal-in-operands",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}\\let\\SavedPercent=\\%\\newcommand{\\Percent}{\\%}\\ifx\\%\\relax\\fi",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\\let\\SavedPercent=\\%\\newcommand{\\Percent}{\\%}\\ifx\\%\\relax\\fi\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "split-unmodeled-before-config",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\newcommand*{\\Name}{x}\\def\\Hl#1{\\textbf{#1}}\\tikzstyle{n}=[draw]\\makeatletter\\def\\x@y{}\\makeatother\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\newcommand*{\\Name}{x}\\def\\Hl#1{\\textbf{#1}}\\tikzstyle{n}=[draw]\\makeatletter\\def\\x@y{}\\makeatother\\setCJKmainfont{Noto Sans CJK JP}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "split-continuation-lines",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\newcommand*{\\Hl}[1]\n{\\textbf{#1}}\\makeatletter\\newcommand\\my@font\n{Noto Sans CJK JP}\\makeatother\\tikzstyle{box}=[\ndraw\n]\n\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\newcommand*{\\Hl}[1]\n{\\textbf{#1}}\\makeatletter\\newcommand\\my@font\n{Noto Sans CJK JP}\\makeatother\\tikzstyle{box}=[\ndraw\n]\n\\setCJKmainfont{Noto Sans CJK JP}\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "split-text-line-stays-body",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "A\n\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\nA\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ]
    }
  },
  {
    "id": "split-star-commands-plain-tikz",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock{TexkitTest}\n{\"4E00->\"4E00}\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=20.0pt",
          "H-PERIOD=20.4pt"
        ]
      }
    }
  },
  {
    "id": "split-star-commands-plain-char",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "A\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock{TexkitTest}\n{\"4E00->\"4E00}A\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=20.0pt",
          "H-PERIOD=20.4pt"
        ]
      }
    }
  },
  {
    "id": "split-star-commands-plain-literal",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\%\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock{TexkitTest}\n{\"4E00->\"4E00}\\%\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=20.0pt",
          "H-PERIOD=20.4pt"
        ]
      }
    }
  },
  {
    "id": "split-star-commands-star-tikz",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth*{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock*{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth*{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock*{TexkitTest}\n{\"4E00->\"4E00}\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=10.0pt",
          "H-PERIOD=32.4pt"
        ]
      }
    }
  },
  {
    "id": "split-star-commands-star-char",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "A\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth*{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock*{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth*{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock*{TexkitTest}\n{\"4E00->\"4E00}A\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=10.0pt",
          "H-PERIOD=32.4pt"
        ]
      }
    }
  },
  {
    "id": "split-star-commands-star-literal",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\%\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth*{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock*{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth*{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock*{TexkitTest}\n{\"4E00->\"4E00}\\%\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=10.0pt",
          "H-PERIOD=32.4pt"
        ]
      }
    }
  },
  {
    "id": "split-star-commands-space-star-tikz",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth *{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock *{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth *{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock *{TexkitTest}\n{\"4E00->\"4E00}\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=10.0pt",
          "H-PERIOD=32.4pt"
        ]
      }
    }
  },
  {
    "id": "split-star-commands-space-star-char",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "A\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth *{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock *{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth *{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock *{TexkitTest}\n{\"4E00->\"4E00}A\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=10.0pt",
          "H-PERIOD=32.4pt"
        ]
      }
    }
  },
  {
    "id": "split-star-commands-space-star-literal",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\%\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth *{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock *{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth *{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock *{TexkitTest}\n{\"4E00->\"4E00}\\%\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=10.0pt",
          "H-PERIOD=32.4pt"
        ]
      }
    }
  },
  {
    "id": "split-star-commands-newline-star-tikz",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth\n*{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock\n*{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth\n*{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock\n*{TexkitTest}\n{\"4E00->\"4E00}\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=10.0pt",
          "H-PERIOD=32.4pt"
        ]
      }
    }
  },
  {
    "id": "split-star-commands-newline-star-char",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "A\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth\n*{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock\n*{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth\n*{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock\n*{TexkitTest}\n{\"4E00->\"4E00}A\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=10.0pt",
          "H-PERIOD=32.4pt"
        ]
      }
    }
  },
  {
    "id": "split-star-commands-newline-star-literal",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\%\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKsetwidth\n*{\u3002}\n{2em}\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\xeCJKDeclareSubCJKBlock\n*{TexkitTest}\n{\"4E00->\"4E00}",
    "raw": "\\xeCJKsetwidth\n*{\u3002}\n{2em}\\xeCJKDeclareSubCJKBlock\n*{TexkitTest}\n{\"4E00->\"4E00}\\%\\tikz\\node{\\setbox0=\\hbox{\u3002}\\typeout{W-PERIOD=\\the\\wd0}\\setbox0=\\vbox{\\hsize=30pt\\noindent \u4e2d\u3002\u4e2d\u3002\u4e2d\u3002\\par}\\typeout{H-PERIOD=\\the\\ht0}\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "log": {
        "includes": [
          "W-PERIOD=10.0pt",
          "H-PERIOD=32.4pt"
        ]
      }
    }
  },
  {
    "id": "sig-xecjk-trailing-space",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\textbf{\u4e2d}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK SC} [BoldFont=Noto Sans CJK JP Bold]",
    "raw": "\\setCJKmainfont{Noto Sans CJK SC} [BoldFont=Noto Sans CJK JP Bold]\n\\tikz\\node{\\textbf{\u4e2d}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Bold"
        }
      ],
      "text": {
        "excludes": [
          "BoldFont"
        ]
      }
    }
  },
  {
    "id": "sig-xecjk-trailing-next-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\textbf{\u4e2d}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK SC}\n[BoldFont=Noto Sans CJK JP Bold]",
    "raw": "\\setCJKmainfont{Noto Sans CJK SC}\n[BoldFont=Noto Sans CJK JP Bold]\n\\tikz\\node{\\textbf{\u4e2d}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Bold"
        }
      ],
      "text": {
        "excludes": [
          "BoldFont"
        ]
      }
    }
  },
  {
    "id": "sig-xecjk-leading-and-trailing",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont[BoldFont=Noto Sans CJK JP Bold]{Noto Sans CJK SC}[Scale=2]",
    "raw": "\\documentclass{standalone}\n\\setCJKmainfont[BoldFont=Noto Sans CJK JP Bold]{Noto Sans CJK SC}[Scale=2]\n\\begin{document}\n\\tikz\\node{\u4e2d};\n\\end{document}\n",
    "expect": {
      "status": "tex-error",
      "fallback": "none",
      "firstError": "LaTeX Error: Missing \\begin{document}"
    }
  },
  {
    "id": "sig-xecjk-trailing-after-blank-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\n[BoldFont=Noto Sans CJK JP Bold]\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK SC}",
    "raw": "\\setCJKmainfont{Noto Sans CJK SC}\n\n[BoldFont=Noto Sans CJK JP Bold]\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "includes": [
          "[BoldFont="
        ]
      }
    }
  },
  {
    "id": "sig-xecjk-trailing-comment-then-blank",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\n[BoldFont=Noto Sans CJK JP Bold]\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK SC}% note",
    "raw": "\\setCJKmainfont{Noto Sans CJK SC}% note\n\n[BoldFont=Noto Sans CJK JP Bold]\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "includes": [
          "[BoldFont="
        ]
      }
    }
  },
  {
    "id": "sig-xecjk-trailing-after-comment-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\textbf{\u4e2d}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK SC}\n% note\n[BoldFont=Noto Sans CJK JP Bold]",
    "raw": "\\setCJKmainfont{Noto Sans CJK SC}\n% note\n[BoldFont=Noto Sans CJK JP Bold]\n\\tikz\\node{\\textbf{\u4e2d}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Bold"
        }
      ],
      "text": {
        "excludes": [
          "BoldFont"
        ]
      }
    }
  },
  {
    "id": "sig-fontspec-rm-control",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setmathrm[Scale=1.7]{lmroman10-regular.otf}",
    "raw": "\\usepackage{fontspec}\\setmathrm[Scale=1.7]{lmroman10-regular.otf}\n\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "sig-fontspec-rm-same-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setmathrm[Scale=1.1]{lmroman10-regular.otf}[Scale=1.7]",
    "raw": "\\usepackage{fontspec}\\setmathrm[Scale=1.1]{lmroman10-regular.otf}[Scale=1.7]\n\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "markerSameAs": {
        "marker": "TEXKIT-W",
        "caseId": "sig-fontspec-rm-control"
      },
      "text": {
        "excludes": [
          "Scale"
        ]
      }
    }
  },
  {
    "id": "sig-fontspec-rm-next-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setmathrm[Scale=1.1]{lmroman10-regular.otf}\n[Scale=1.7]",
    "raw": "\\usepackage{fontspec}\\setmathrm[Scale=1.1]{lmroman10-regular.otf}\n[Scale=1.7]\n\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "markerSameAs": {
        "marker": "TEXKIT-W",
        "caseId": "sig-fontspec-rm-control"
      },
      "text": {
        "excludes": [
          "Scale"
        ]
      }
    }
  },
  {
    "id": "sig-fontspec-boldrm-control",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\mathversion{bold}\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setboldmathrm[Scale=1.7]{lmroman10-regular.otf}",
    "raw": "\\usepackage{fontspec}\\setboldmathrm[Scale=1.7]{lmroman10-regular.otf}\n\\mathversion{bold}\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "sig-fontspec-boldrm-same-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\mathversion{bold}\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setboldmathrm[Scale=1.1]{lmroman10-regular.otf}[Scale=1.7]",
    "raw": "\\usepackage{fontspec}\\setboldmathrm[Scale=1.1]{lmroman10-regular.otf}[Scale=1.7]\n\\mathversion{bold}\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "markerSameAs": {
        "marker": "TEXKIT-W",
        "caseId": "sig-fontspec-boldrm-control"
      },
      "text": {
        "excludes": [
          "Scale"
        ]
      }
    }
  },
  {
    "id": "sig-fontspec-boldrm-next-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\mathversion{bold}\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setboldmathrm[Scale=1.1]{lmroman10-regular.otf}\n[Scale=1.7]",
    "raw": "\\usepackage{fontspec}\\setboldmathrm[Scale=1.1]{lmroman10-regular.otf}\n[Scale=1.7]\n\\mathversion{bold}\\setbox0=\\hbox{$\\mathrm{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "markerSameAs": {
        "marker": "TEXKIT-W",
        "caseId": "sig-fontspec-boldrm-control"
      },
      "text": {
        "excludes": [
          "Scale"
        ]
      }
    }
  },
  {
    "id": "sig-fontspec-sf-control",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{$\\mathsf{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathsf{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setmathsf[Scale=1.7]{lmroman10-regular.otf}",
    "raw": "\\usepackage{fontspec}\\setmathsf[Scale=1.7]{lmroman10-regular.otf}\n\\setbox0=\\hbox{$\\mathsf{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathsf{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "sig-fontspec-sf-same-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{$\\mathsf{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathsf{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setmathsf[Scale=1.1]{lmroman10-regular.otf}[Scale=1.7]",
    "raw": "\\usepackage{fontspec}\\setmathsf[Scale=1.1]{lmroman10-regular.otf}[Scale=1.7]\n\\setbox0=\\hbox{$\\mathsf{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathsf{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "markerSameAs": {
        "marker": "TEXKIT-W",
        "caseId": "sig-fontspec-sf-control"
      },
      "text": {
        "excludes": [
          "Scale"
        ]
      }
    }
  },
  {
    "id": "sig-fontspec-sf-next-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{$\\mathsf{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathsf{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setmathsf[Scale=1.1]{lmroman10-regular.otf}\n[Scale=1.7]",
    "raw": "\\usepackage{fontspec}\\setmathsf[Scale=1.1]{lmroman10-regular.otf}\n[Scale=1.7]\n\\setbox0=\\hbox{$\\mathsf{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathsf{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "markerSameAs": {
        "marker": "TEXKIT-W",
        "caseId": "sig-fontspec-sf-control"
      },
      "text": {
        "excludes": [
          "Scale"
        ]
      }
    }
  },
  {
    "id": "sig-fontspec-tt-control",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{$\\mathtt{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathtt{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setmathtt[Scale=1.7]{lmroman10-regular.otf}",
    "raw": "\\usepackage{fontspec}\\setmathtt[Scale=1.7]{lmroman10-regular.otf}\n\\setbox0=\\hbox{$\\mathtt{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathtt{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "sig-fontspec-tt-same-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{$\\mathtt{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathtt{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setmathtt[Scale=1.1]{lmroman10-regular.otf}[Scale=1.7]",
    "raw": "\\usepackage{fontspec}\\setmathtt[Scale=1.1]{lmroman10-regular.otf}[Scale=1.7]\n\\setbox0=\\hbox{$\\mathtt{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathtt{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "markerSameAs": {
        "marker": "TEXKIT-W",
        "caseId": "sig-fontspec-tt-control"
      },
      "text": {
        "excludes": [
          "Scale"
        ]
      }
    }
  },
  {
    "id": "sig-fontspec-tt-next-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\setbox0=\\hbox{$\\mathtt{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathtt{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setmathtt[Scale=1.1]{lmroman10-regular.otf}\n[Scale=1.7]",
    "raw": "\\usepackage{fontspec}\\setmathtt[Scale=1.1]{lmroman10-regular.otf}\n[Scale=1.7]\n\\setbox0=\\hbox{$\\mathtt{ABC}$}\\typeout{TEXKIT-W=\\the\\wd0}\\tikz\\node{\u4e2d $\\mathtt{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "markerSameAs": {
        "marker": "TEXKIT-W",
        "caseId": "sig-fontspec-tt-control"
      },
      "text": {
        "excludes": [
          "Scale"
        ]
      }
    }
  },
  {
    "id": "sig-usepackage-options-and-date",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage[no-math]{fontspec}\n[2020/01/01]\n\\RequirePackage[fontset=none]{ctex}\n[2020/01/01]",
    "raw": "\\usepackage[no-math]{fontspec}\n[2020/01/01]\n\\RequirePackage[fontset=none]{ctex}\n[2020/01/01]\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "excludes": [
          "2020/01/01"
        ]
      },
      "log": {
        "excludes": [
          "Option clash"
        ]
      }
    }
  },
  {
    "id": "sig-usetikzlibrary-next-line-bracket",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "[x]\n\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK JP}\\usetikzlibrary{arrows.meta}",
    "raw": "\\setCJKmainfont{Noto Sans CJK JP}\\usetikzlibrary{arrows.meta}\n[x]\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Regular"
        }
      ],
      "text": {
        "includes": [
          "[x]"
        ]
      }
    }
  },
  {
    "id": "sig-xparse-nested-trailing",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\textbf{\u4e2d}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK SC}[NFSSFamily=CJK[probe],BoldFont=Noto Sans CJK JP Bold]",
    "raw": "\\setCJKmainfont{Noto Sans CJK SC}[NFSSFamily=CJK[probe],BoldFont=Noto Sans CJK JP Bold]\n\\tikz\\node{\\textbf{\u4e2d}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Bold"
        }
      ],
      "text": {
        "excludes": [
          "probe"
        ]
      }
    }
  },
  {
    "id": "sig-xparse-nested-leading",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans",
      "ja"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\textbf{\u4e2d}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont[NFSSFamily=CJK[probe],BoldFont=Noto Sans CJK JP Bold]{Noto Sans CJK SC}",
    "raw": "\\setCJKmainfont[NFSSFamily=CJK[probe],BoldFont=Noto Sans CJK JP Bold]{Noto Sans CJK SC}\n\\tikz\\node{\\textbf{\u4e2d}};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKjp-Bold"
        }
      ],
      "text": {
        "excludes": [
          "probe"
        ]
      }
    }
  },
  {
    "id": "sig-xparse-nested-fontspec",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "blockPreamble": "\\usepackage{fontspec}\\setmathrm[NFSSFamily=M[probe]]{lmroman10-regular.otf}",
    "raw": "\\usepackage{fontspec}\\setmathrm[NFSSFamily=M[probe]]{lmroman10-regular.otf}\n\\tikz\\node{\u4e2d $\\mathrm{ABC}$};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "excludes": [
          "probe"
        ]
      }
    }
  },
  {
    "id": "sig-xparse-braced-bracket",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{Noto Sans CJK SC}[NFSSFamily={CJK]x}]",
    "raw": "\\setCJKmainfont{Noto Sans CJK SC}[NFSSFamily={CJK]x}]\n\\tikz\\node{\u4e2d};",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "sig-traditional-default-bracket",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\Open{}\\Open[x]};",
    "blockPreamble": "\\newcommand{\\Open}[1][[]{(#1)}",
    "raw": "\\newcommand{\\Open}[1][[]{(#1)}\n\\tikz\\node{\\Open{}\\Open[x]};",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "includes": [
          "([)",
          "(x)"
        ]
      }
    }
  },
  {
    "id": "shell-grouped-body-same-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "{\\tikz\\node{\u4e2d\u6587};}\\tikz\\node{OK};",
    "raw": "\\begin{document}{\\tikz\\node{\u4e2d\u6587};}\\tikz\\node{OK};\\end{document}",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "includes": [
          "\u4e2d\u6587",
          "OK"
        ]
      }
    }
  },
  {
    "id": "shell-grouped-body-next-line",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "{\\tikz\\node{\u4e2d\u6587};}\\tikz\\node{OK};",
    "raw": "\\begin{document}\n{\\tikz\\node{\u4e2d\u6587};}\\tikz\\node{OK};\\end{document}",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "includes": [
          "\u4e2d\u6587",
          "OK"
        ]
      }
    }
  },
  {
    "id": "shell-documentclass-options-date",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "blockPreamble": "\\usepackage{amsmath}",
    "raw": "\\documentclass[tikz]{standalone}[2020/01/01]\\usepackage{amsmath}\n\\begin{document}\\tikz\\node{\u4e2d};\\end{document}",
    "expect": {
      "status": "ok",
      "fallback": "none"
    }
  },
  {
    "id": "shell-trailing-after-end",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d};",
    "raw": "\\begin{document}\\tikz\\node{\u4e2d};\\end{document}TRAILING",
    "expect": {
      "status": "ok",
      "fallback": "none",
      "text": {
        "excludes": [
          "TRAILING"
        ]
      }
    }
  },
  {
    "id": "ctex-windows-heiti-then-bold",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{{\\heiti \u9ed1}\\textbf{\u7c97}};",
    "blockPreamble": "\\usepackage[fontset=windows]{ctex}",
    "raw": "\\usepackage[fontset=windows]{ctex}\n\\tikz\\node{{\\heiti \u9ed1}\\textbf{\u7c97}};",
    "expect": {
      "status": "ok",
      "fallback": null,
      "runs": [
        {
          "text": "\u9ed1",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u7c97",
          "face": "NotoSansCJKsc-Bold"
        }
      ]
    }
  },
  {
    "id": "ctex-windows-bold-then-heiti",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\\textbf{\u7c97}{\\heiti \u9ed1}};",
    "blockPreamble": "\\usepackage[fontset=windows]{ctex}",
    "raw": "\\usepackage[fontset=windows]{ctex}\n\\tikz\\node{\\textbf{\u7c97}{\\heiti \u9ed1}};",
    "expect": {
      "status": "ok",
      "fallback": null,
      "runs": [
        {
          "text": "\u9ed1",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u7c97",
          "face": "NotoSansCJKsc-Bold"
        }
      ]
    }
  },
  {
    "id": "direct-simsun",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\tikz\\node{\u4e2d\\textbf{\u7c97}};",
    "blockPreamble": "\\IfPackageLoadedTF{xeCJK}{}{\\usepackage{xeCJK}}\\setCJKmainfont{SimSun}",
    "raw": "\\setCJKmainfont{SimSun}\n\\tikz\\node{\u4e2d\\textbf{\u7c97}};",
    "expect": {
      "status": "ok",
      "fallback": null,
      "runs": [
        {
          "text": "\u4e2d",
          "face": "NotoSansCJKsc-Regular"
        },
        {
          "text": "\u7c97",
          "face": "NotoSansCJKsc-Bold"
        }
      ]
    }
  },
  {
    "id": "iffontexists",
    "main": "zh-Hans",
    "languages": [
      "zh-Hans"
    ],
    "hangulBlocks": false,
    "body": "\\IfFontExistsTF{Nonexistent Font XYZ}{\\typeout{EXISTS-MISSING=YES}}{\\typeout{EXISTS-MISSING=NO}}\\IfFontExistsTF{Noto Sans CJK SC}{\\typeout{EXISTS-BUILTIN=YES}}{\\typeout{EXISTS-BUILTIN=NO}}\\tikz\\node{Hello};",
    "raw": "\\IfFontExistsTF{Nonexistent Font XYZ}{\\typeout{EXISTS-MISSING=YES}}{\\typeout{EXISTS-MISSING=NO}}\\IfFontExistsTF{Noto Sans CJK SC}{\\typeout{EXISTS-BUILTIN=YES}}{\\typeout{EXISTS-BUILTIN=NO}}\\tikz\\node{Hello};",
    "expect": {
      "status": "ok",
      "fallback": null,
      "log": {
        "includes": [
          "EXISTS-MISSING=YES",
          "EXISTS-BUILTIN=YES"
        ],
        "excludes": [
          "EXISTS-MISSING=NO",
          "EXISTS-BUILTIN=NO"
        ]
      }
    }
  }
];
