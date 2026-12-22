<#
.SYNOPSIS
    Generates one introduction clip per Sarvam Bulbul v3 voice and converts each clip to MP4.

.DESCRIPTION
    Reads the Sarvam API key from the SARVAM_API_KEY user environment variable, sends the
    script text to the Sarvam text-to-speech endpoint once per voice, saves each result as WAV,
    and converts it to MP4 (AAC) with ffmpeg. The key is never written to disk.

.EXAMPLE
    .\generate-voice-clips.ps1

.EXAMPLE
    .\generate-voice-clips.ps1 -ScriptFilePath .\voice-script.txt -OutputDirectory .\output
#>
[CmdletBinding()]
param(
    [string] $ScriptFilePath = (Join-Path $PSScriptRoot 'voice-script.txt'),
    [string] $OutputDirectory = (Join-Path $PSScriptRoot 'output'),
    [string] $FfmpegPath = 'C:\Users\adity\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.1-full_build\bin\ffmpeg.exe'
)

$ErrorActionPreference = 'Stop'

class ApiKeyProvider {
    static [string] ReadFromUserEnvironment([string] $variableName) {
        $apiKey = [Environment]::GetEnvironmentVariable($variableName, 'User')
        if ([string]::IsNullOrWhiteSpace($apiKey)) {
            throw "$variableName is not set in the user environment."
        }
        return $apiKey
    }
}

class ScriptTextLoader {
    static [string] Load([string] $filePath) {
        if (-not (Test-Path -LiteralPath $filePath)) {
            throw "Script file not found: $filePath"
        }
        return [IO.File]::ReadAllText($filePath, [Text.Encoding]::UTF8).Trim()
    }
}

class SarvamSpeechClient {
    [string] $ApiKey
    [string] $Endpoint
    [string] $ModelName
    [string] $LanguageCode

    SarvamSpeechClient([string] $apiKey) {
        $this.ApiKey = $apiKey
        $this.Endpoint = 'https://api.sarvam.ai/text-to-speech'
        $this.ModelName = 'bulbul:v3'
        $this.LanguageCode = 'hi-IN'
    }

    [byte[]] SynthesizeWav([string] $speakerName, [string] $text) {
        $requestBody = @{
            text                = $text
            target_language_code = $this.LanguageCode
            model               = $this.ModelName
            speaker             = $speakerName
            pace                = 1.0
            output_audio_codec  = 'wav'
        } | ConvertTo-Json

        $response = Invoke-RestMethod -Method Post -Uri $this.Endpoint `
            -Headers @{ 'api-subscription-key' = $this.ApiKey } `
            -ContentType 'application/json; charset=utf-8' `
            -Body ([Text.Encoding]::UTF8.GetBytes($requestBody))

        return [Convert]::FromBase64String($response.audios[0])
    }
}

class AudioConverter {
    [string] $FfmpegPath
    [int] $TimeoutMilliseconds

    AudioConverter([string] $ffmpegPath) {
        $this.FfmpegPath = $ffmpegPath
        $this.TimeoutMilliseconds = 60000
    }

    [void] ConvertWavToMp4([string] $wavPath, [string] $mp4Path) {
        Remove-Item -LiteralPath $mp4Path -ErrorAction SilentlyContinue

        $ffmpegArguments = @(
            '-nostdin', '-y', '-loglevel', 'error',
            '-i', "`"$wavPath`"",
            '-c:a', 'aac', '-b:a', '96k',
            '-movflags', '+faststart',
            "`"$mp4Path`""
        )

        $process = Start-Process -FilePath $this.FfmpegPath -ArgumentList $ffmpegArguments -PassThru -NoNewWindow
        if (-not $process.WaitForExit($this.TimeoutMilliseconds)) {
            $process.Kill()
            throw "ffmpeg timed out converting $wavPath"
        }

        # Start-Process exit codes are unreliable here, so check the output file instead.
        if (-not (Test-Path -LiteralPath $mp4Path) -or (Get-Item -LiteralPath $mp4Path).Length -lt 1000) {
            throw "ffmpeg did not produce a valid file for $wavPath"
        }
    }
}

class VoiceClipGenerator {
    [string[]] $SpeakerNames
    [string] $ScriptText
    [string] $WavDirectory
    [string] $Mp4Directory
    [SarvamSpeechClient] $SpeechClient
    [AudioConverter] $Converter

    VoiceClipGenerator([string] $apiKey, [string] $scriptText, [string] $outputDirectory, [string] $ffmpegPath) {
        $this.SpeakerNames = @(
            'shubh', 'aditya', 'ritu', 'priya', 'neha', 'rahul', 'pooja', 'rohan', 'simran', 'kavya',
            'amit', 'dev', 'ishita', 'shreya', 'ratan', 'varun', 'manan', 'sumit', 'roopa', 'kabir',
            'aayan', 'ashutosh', 'advait', 'anand', 'tanya', 'tarun', 'sunny', 'mani', 'gokul', 'vijay',
            'shruti', 'suhani', 'mohit', 'kavitha', 'rehan', 'soham', 'rupali'
        )
        $this.ScriptText = $scriptText
        $this.WavDirectory = Join-Path $outputDirectory 'wav'
        $this.Mp4Directory = Join-Path $outputDirectory 'mp4'
        $this.SpeechClient = [SarvamSpeechClient]::new($apiKey)
        $this.Converter = [AudioConverter]::new($ffmpegPath)
    }

    [void] Run() {
        New-Item -ItemType Directory -Force -Path $this.WavDirectory, $this.Mp4Directory | Out-Null

        foreach ($speakerName in $this.SpeakerNames) {
            $wavPath = Join-Path $this.WavDirectory "$speakerName.wav"
            $mp4Path = Join-Path $this.Mp4Directory "$speakerName.mp4"

            $wavBytes = $this.SpeechClient.SynthesizeWav($speakerName, $this.ScriptText)
            [IO.File]::WriteAllBytes($wavPath, $wavBytes)
            $this.Converter.ConvertWavToMp4($wavPath, $mp4Path)

            Write-Output ('{0}: {1} bytes' -f $speakerName, (Get-Item -LiteralPath $mp4Path).Length)
        }

        Write-Output 'Done.'
    }
}

$apiKey = [ApiKeyProvider]::ReadFromUserEnvironment('SARVAM_API_KEY')
$scriptText = [ScriptTextLoader]::Load($ScriptFilePath)
$generator = [VoiceClipGenerator]::new($apiKey, $scriptText, $OutputDirectory, $FfmpegPath)
$generator.Run()
