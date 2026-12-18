_more_restore_zdotdir
if [[ "${ZDOTDIR-$HOME}" != "$_more_init_dir" && -r "${ZDOTDIR-$HOME}/.zlogin" ]]; then
  source "${ZDOTDIR-$HOME}/.zlogin"
fi
unfunction _more_restore_zdotdir _more_save_zdotdir
unset _more_init_dir _more_user_has_zdotdir _more_user_zdotdir

# macOS can report US-ASCII for inherited locales such as C.UTF-8.
# ZLE needs a working UTF-8 locale to edit multibyte input.
if [[ "$(/usr/bin/locale charmap)" != UTF-8 ]]; then
  if [[ -n "$LC_ALL" ]]; then
    export LC_ALL=en_US.UTF-8
  else
    export LC_CTYPE=en_US.UTF-8
  fi
fi
setopt multibyte

typeset -ga _more_agents=( ${=MORE_AGENTS} )
unset MORE_AGENTS
autoload -Uz add-zsh-hook

_more_preexec() {
  emulate -L zsh
  local -a words
  # The second preexec argument can omit long words. The third is the full command.
  words=( ${(z)3} )
  local first="${(Q)words[1]}"
  first="${first:t}"
  if (( $_more_agents[(Ie)$first] )); then
    printf '\e]633;C;%s\a' "$first"
  else
    printf '\e]633;C\a'
  fi
}

_more_precmd() {
  printf '\e]633;A\a'
}

add-zsh-hook preexec _more_preexec
add-zsh-hook precmd _more_precmd

_more_start() {
  local directory="$MORE_PROJECT_CWD" executable="$MORE_AGENT_EXECUTABLE" session="$MORE_RESUME_ID" agent="$MORE_AGENT"
  unset MORE_PROJECT_CWD MORE_AGENT_EXECUTABLE MORE_RESUME_ID MORE_AGENT
  builtin cd -- "$directory" || return
  if [[ -n "$executable" ]]; then
    printf '\e]633;C;%s\a' "$agent"
    if [[ -n "$session" ]]; then
      if [[ "$agent" == "kimi" ]]; then
        "$executable" --session "$session"
      else
        "$executable" resume "$session"
      fi
    else
      "$executable"
    fi
  fi
}
_more_start
unfunction _more_start
